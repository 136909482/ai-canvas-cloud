import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";

const browserUrl = process.env.CANVAS_BROWSER_URL;
const playwrightModule = process.env.BROWSER_TEST_PLAYWRIGHT_MODULE;
const executablePath = process.env.BROWSER_TEST_EXECUTABLE;
const enabled = browserUrl && playwrightModule && executablePath;

const browserOptions = {
  skip: enabled
    ? false
    : "CANVAS_BROWSER_URL, BROWSER_TEST_PLAYWRIGHT_MODULE and BROWSER_TEST_EXECUTABLE are required",
  timeout: 60_000,
};

async function withCanvas(run) {
  const { chromium } = await import(pathToFileURL(playwrightModule).href);
  const browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 950 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const stamp = "2026-11-18T00:00:00.000Z";
  const workspace = {
    id: "22222222-2222-4222-8222-222222222222",
    type: "personal",
    name: "测试空间",
    role: "owner",
    status: "active",
    planKey: "free",
  };
  const project = {
    id: "66666666-6666-4666-8666-666666666666",
    name: "生成流光",
    version: 0,
    lastSequence: 0,
    nodeCount: 0,
    edgeCount: 0,
    archivedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    let json = {};
    if (path === "/auth/session")
      json = {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          userNumber: 1,
          username: "设计师",
          email: "qa@example.test",
          status: "active",
          emailVerified: true,
        },
        workspace,
      };
    else if (path === "/workspaces/current") json = { workspace };
    else if (path === "/settings")
      json = { settings: { autosaveIntervalMs: 60000 } };
    else if (path === "/credits")
      json = { available: 0, reserved: 0, updatedAt: stamp };
    else if (path === "/official-models/health")
      json = {
        asOf: stamp,
        models: [100, 50, 0].map((rate, i) => ({
          id: "m" + i,
          name: "model-" + i,
          successRate: rate,
          hours: [...Array(23).fill(null), rate],
        })),
      };
    else if (path === "/announcements") json = { items: [] };
    else if (path === "/projects")
      json = { projects: [project], nextCursor: null };
    else if (path === `/projects/${project.id}`) json = { project };
    else if (path === `/projects/${project.id}/graph`)
      json = {
        projectId: project.id,
        version: 0,
        sequence: 0,
        nodes: [],
        edges: [],
      };
    await route.fulfill({ json });
  });
  try {
    await page.goto(new URL("/canvas", browserUrl).href);
    await page.locator(".react-flow").waitFor();
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

test(
  "the canvas keeps its normal cursor across surfaces and retains tool cursors",
  browserOptions,
  () =>
    withCanvas(async (page) => {
      const { image, generation } = await page.evaluate(async () => {
        const { useCanvasStore } = await import("/src/store/useCanvasStore.ts");
        const canvas = useCanvasStore.getState();
        const image = canvas.addNodeByType(
          "imageNode",
          { x: 235, y: 230 },
          "exact",
        );
        const generation = canvas.addNodeByType(
          "generateNode",
          { x: 840, y: 230 },
          "exact",
        );
        canvas.selectNode(generation);
        return { image, generation };
      });
      const imageNode = page.getByTestId(`node-${image}`);
      const generationNode = page.getByTestId(`node-${generation}`);
      const panel = page.locator(".canvas-generation-panel");
      const minimap = page.locator(".react-flow__minimap-svg");
      const readCursorAt = ({ x, y }) =>
        page.evaluate(
          ({ x, y }) =>
            getComputedStyle(document.elementFromPoint(x, y)).cursor,
          { x, y },
        );
      const cursorAt = async (locator, { left, top } = {}) => {
        await locator.waitFor();
        const box = await locator.boundingBox();
        const point = {
          x: box.x + (left ?? box.width / 2),
          y: box.y + (top ?? box.height / 2),
        };
        await page.mouse.move(point.x, point.y);
        return readCursorAt(point);
      };

      const blank = { x: 1210, y: 185 };
      await page.mouse.move(blank.x, blank.y);
      const normal = await readCursorAt(blank);
      assert.match(normal, /^url\(.*\) 2 2, default$/);
      assert.equal(await cursorAt(imageNode), normal, "image node");
      assert.equal(
        await cursorAt(panel, { left: 4 }),
        normal,
        "generation panel",
      );
      assert.equal(await cursorAt(minimap), normal, "minimap");
      assert.equal(
        await cursorAt(page.getByTestId("expand-generation-prompt")),
        normal,
        "generation panel button",
      );
      assert.equal(
        await cursorAt(panel.locator(".prompt-editor-scrollbar"), { top: 4 }),
        normal,
        "prompt editor padding",
      );
      assert.equal(
        await cursorAt(panel.locator('[contenteditable="true"]')),
        "text",
      );
      assert.equal(
        await cursorAt(
          generationNode.locator(
            ".react-flow__resize-control.handle.bottom.right",
          ),
        ),
        "nwse-resize",
      );
      await cursorAt(imageNode);
      assert.equal(
        await cursorAt(imageNode.locator(".react-flow__handle-right")),
        "crosshair",
      );

      await page.getByTestId("toolbar-hand").click();
      await page.mouse.move(blank.x, blank.y);
      assert.equal(await readCursorAt(blank), "grab");
      await page.mouse.down();
      const moved = { x: blank.x + 45, y: blank.y + 35 };
      await page.mouse.move(moved.x, moved.y, { steps: 5 });
      assert.equal(await readCursorAt(moved), "grabbing");
      await page.mouse.up();
      await page.getByTestId("toolbar-select").click();
      await page.mouse.move(blank.x, blank.y);
      assert.equal(await readCursorAt(blank), normal);
    }),
);

test(
  "uploaded images and generated results meet the same rounded node border",
  browserOptions,
  () =>
    withCanvas(async (page) => {
      const { uploaded, generated } = await page.evaluate(async () => {
        const { useCanvasStore } = await import("/src/store/useCanvasStore.ts");
        const store = useCanvasStore.getState();
        const uploaded = store.addNodeByType(
          "imageNode",
          { x: 165, y: 200 },
          "exact",
        );
        const generated = store.addNodeByType(
          "generateNode",
          { x: 770, y: 200 },
          "exact",
        );
        const image = document.createElement("canvas");
        image.width = 640;
        image.height = 360;
        const context = image.getContext("2d");
        context.fillStyle = "#f1eee5";
        context.fillRect(0, 0, image.width, image.height);
        const imageUrl = image.toDataURL();

        // Load the dimensions previously saved with padded upload nodes.
        store.updateNodeData(uploaded, {
          imageUrl,
          name: "上传图片",
          imageNaturalWidth: image.width,
          imageNaturalHeight: image.height,
          width: 512,
          height: 293,
        });
        store.updateNodeData(generated, {
          imageUrl,
          prompt: "生成图片",
          status: "done",
          width: 512,
          height: 289,
        });
        return { uploaded, generated };
      });

      await page.waitForFunction(async (id) => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        return store
          .getState()
          .nodes.some(
            (node) =>
              node.id === id && node.width === 502 && node.height === 283,
          );
      }, uploaded);

      const readFrame = async (id) => {
        const node = page.getByTestId(`node-${id}`);
        const preview = node.locator("[data-canvas-image-preview] img");
        await preview.waitFor();
        return preview.evaluate((image) => {
          const shell = image.closest(".node-shell");
          const frame = image.closest(".node-drag-handle");
          const shellStyle = getComputedStyle(shell);
          const frameStyle = getComputedStyle(frame);
          return {
            left: image.offsetParent.parentElement.offsetLeft,
            top: image.offsetParent.parentElement.offsetTop,
            widthGap: shell.clientWidth - image.clientWidth,
            heightGap: shell.clientHeight - image.clientHeight,
            outerRadius: shellStyle.borderBottomRightRadius,
            innerRadius: frameStyle.borderBottomRightRadius,
            fit: getComputedStyle(image).objectFit,
          };
        });
      };
      const uploadFrame = await readFrame(uploaded);
      assert.deepEqual(uploadFrame, await readFrame(generated));
      assert.equal(uploadFrame.left, 0);
      assert.equal(uploadFrame.top, 0);
      assert.equal(uploadFrame.widthGap, 0);
      assert.equal(uploadFrame.heightGap, 0);
      assert.equal(uploadFrame.fit, "contain");
      const preview = page
        .getByTestId(`node-${uploaded}`)
        .getByAltText("上传图片");
      await preview.dblclick();
      await page.getByRole("button", { name: "关闭预览" }).click();
    }),
);

test(
  "image corners resize live without project updates until a single undoable release",
  browserOptions,
  () =>
    withCanvas(async (page) => {
      const id = await page.evaluate(async () => {
        const { useCanvasStore } = await import("/src/store/useCanvasStore.ts");
        const canvas = useCanvasStore.getState();
        const id = canvas.addNodeByType(
          "imageNode",
          { x: 410, y: 310 },
          "exact",
        );
        const image = document.createElement("canvas");
        image.width = 174;
        image.height = 100;
        canvas.updateNodeData(id, {
          imageUrl: image.toDataURL(),
          imageNaturalWidth: 8749,
          imageNaturalHeight: 5033,
          width: 502,
          height: 290,
        });
        canvas.selectNode(id);
        return id;
      });
      const node = page.getByTestId(`node-${id}`);
      await node.locator("img.opacity-100").waitFor();
      const readGeometry = (action) =>
        page.evaluate(
          async ({ id, action }) => {
            const { useCanvasStore } =
              await import("/src/store/useCanvasStore.ts");
            const { useHistoryStore } =
              await import("/src/store/useHistoryStore.ts");
            if (action) useHistoryStore.getState()[action]();
            const { width, height, position } = useCanvasStore
              .getState()
              .nodes.find((n) => n.id === id);
            return {
              width,
              height,
              position,
              past: useHistoryStore.getState().past.length,
            };
          },
          { id, action },
        );
      for (const [corner, dx, dy] of [
        ["bottom.right", 72, 41],
        ["top.left", 72, 41],
        ["top.right", 72, -41],
        ["bottom.left", 72, -41],
      ]) {
        // Restoring history clears the selection.
        await page.evaluate(async (id) => {
          const { useCanvasStore } =
            await import("/src/store/useCanvasStore.ts");
          useCanvasStore.getState().selectNode(id);
        }, id);
        const handle = node.locator(
          ".react-flow__resize-control.handle." + corner,
        );
        const bounds = await handle.boundingBox();
        const before = await node.boundingBox();
        const initial = await readGeometry();
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 12 });
        const live = await node.boundingBox();
        assert.ok(Math.abs(live.width - before.width) > 50, corner);
        assert.deepEqual(await readGeometry(), initial, corner);
        const fixedX = (r) => r.x + (corner.includes("left") ? r.width : 0);
        const fixedY = (r) => r.y + (corner.includes("top") ? r.height : 0);
        assert.ok(Math.abs(fixedX(live) - fixedX(before)) < 1, corner);
        assert.ok(Math.abs(fixedY(live) - fixedY(before)) < 1, corner);
        await page.mouse.up();
        const final = await readGeometry();
        assert.equal(final.past, initial.past + 1, corner);
        assert.equal(
          final.height,
          Math.round(((final.width - 2) * 5033) / 8749) + 2,
        );
        assert.deepEqual(await node.boundingBox(), live, corner);
        assert.deepEqual(await readGeometry("undo"), initial, corner);
        assert.deepEqual(await readGeometry("redo"), final, corner);
      }
    }),
);

test(
  "resizing any group corner leaves the image and comparison nodes in place",
  browserOptions,
  () =>
    withCanvas(async (page) => {
      const groupId = await page.evaluate(async () => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        const canvas = store.getState();
        canvas.addNodeByType("imageNode", { x: 300, y: 240 }, "exact");
        canvas.addNodeByType("compareNode", { x: 810, y: 240 }, "exact");
        store.setState(({ nodes }) => ({
          nodes: nodes.map((node) => ({ ...node, selected: true })),
        }));
        return canvas.groupSelectedNodes();
      });
      assert.ok(groupId);
      const group = page.locator(`.react-flow__node[data-id="${groupId}"]`);
      const readMembers = () =>
        page.evaluate(async () =>
          (await import("/src/store/useCanvasStore.ts")).useCanvasStore
            .getState()
            .nodes.filter((node) => node.type !== "groupNode")
            .map(({ id, position }) => ({ id, position })),
        );
      // The canvas centers the new group after its first layout pass.
      await page.waitForFunction((id) => {
        const rect = document
          .querySelector(`.react-flow__node[data-id="${id}"]`)
          ?.getBoundingClientRect();
        return rect && Math.abs(rect.left + rect.right - window.innerWidth) < 2;
      }, groupId);
      const members = await readMembers();
      assert.equal(members.length, 2);
      for (const [corner, dx, dy] of [
        ["bottom.left", 64, 48],
        ["top.left", -64, -48],
        ["top.right", 64, -48],
        ["bottom.right", -64, 48],
      ]) {
        const handle = group.locator(
          ".react-flow__resize-control.handle." + corner,
        );
        const box = await handle.boundingBox();
        const before = await group.boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 8 });
        assert.deepEqual(await readMembers(), members, corner + " in progress");
        await page.mouse.up();
        const after = await group.boundingBox();
        assert.ok(Math.abs(after.width - before.width) > 40, corner);
        assert.ok(Math.abs(after.height - before.height) > 30, corner);
        const fixedX = (rect) =>
          rect.x + (corner.includes("left") ? rect.width : 0);
        const fixedY = (rect) =>
          rect.y + (corner.includes("top") ? rect.height : 0);
        assert.ok(Math.abs(fixedX(after) - fixedX(before)) < 1, corner);
        assert.ok(Math.abs(fixedY(after) - fixedY(before)) < 1, corner);
        assert.deepEqual(await readMembers(), members, corner + " released");
      }

      // Drag the enlarged empty band above the cards. Both members must follow.
      const rect = await group.boundingBox();
      const x = rect.x + rect.width / 2;
      const y = rect.y + 50;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 80, y + 48, { steps: 8 });
      await page.mouse.up();
      // The store commits the settled position after the interactive drag ends.
      let moved = await readMembers();
      for (
        let i = 0;
        i < 40 && moved[0].position.x === members[0].position.x;
        i++
      ) {
        await page.waitForTimeout(50);
        moved = await readMembers();
      }
      const dx = moved[0].position.x - members[0].position.x;
      const dy = moved[0].position.y - members[0].position.y;
      assert.ok(dx > 0 && dy > 0);
      assert.deepEqual(moved[1].position, {
        x: members[1].position.x + dx,
        y: members[1].position.y + dy,
      });
    }),
);

test(
  "generation edge flow follows incoming geometry, repeats every five seconds and stops with generation",
  browserOptions,
  () =>
    withCanvas(async (page) => {
      const ids = await page.evaluate(async () => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        const settings = (await import("/src/store/useSettingsStore.ts"))
          .useSettingsStore;
        settings.setState((state) => ({
          config: {
            ...state.config,
            storage: {
              ...state.config.storage,
              canvasPerformanceMode: "quality",
              incomingEdgeAnimationEnabled: false,
              edgeStyle: "default",
            },
          },
        }));
        const first = store
          .getState()
          .addNodeByType("imageNode", { x: 180, y: 90 }, "exact");
        const second = store
          .getState()
          .addNodeByType("imageNode", { x: 180, y: 360 }, "exact");
        const text = store
          .getState()
          .addNodeByType("textNode", { x: 180, y: 630 }, "exact");
        const target = store
          .getState()
          .addNodeByType("generateNode", { x: 850, y: 310 }, "exact");
        const result = store
          .getState()
          .addNodeByType("generateNode", { x: 1350, y: 310 }, "exact");
        // A small in-memory preview is sufficient: this test never calls a Provider.
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 200;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#302840";
        ctx.fillRect(0, 0, 200, 200);
        ctx.fillStyle = "#b8a4e7";
        ctx.beginPath();
        ctx.arc(100, 100, 58, 0, Math.PI * 2);
        ctx.fill();
        const imageUrl = canvas.toDataURL();
        for (const id of [first, second])
          store.getState().updateNodeData(id, {
            imageUrl,
            name: "参考图片.png",
            imageNaturalWidth: 200,
            imageNaturalHeight: 200,
          });
        store
          .getState()
          .updateNodeData(text, { text: "融合两张参考图片，生成新的构图" });
        store.getState().updateNodeData(target, { status: "generating" });
        store.setState({
          edges: [first, second, text]
            .map((source, i) => ({
              id: `incoming-${i}`,
              source,
              target,
              sourceHandle: "output",
              targetHandle: "prompt",
            }))
            .concat([
              {
                id: "outgoing",
                source: target,
                target: result,
                sourceHandle: "image",
                targetHandle: "prompt",
              },
            ]),
        });
        store.setState((state) => ({
          nodes: state.nodes.map((node) => ({ ...node, selected: false })),
        }));
        return { first, target };
      });
      const flows = page.getByTestId("generation-edge-flow");
      await flows.first().waitFor();
      assert.equal(
        await flows.count(),
        3,
        "all incoming references animate even without selection or selection animation",
      );
      assert.equal(
        await page
          .locator('[data-id="outgoing"] .canvas-generation-edge-flow')
          .count(),
        0,
      );
      const settings = (patch) =>
        page.evaluate(async (value) => {
          const store = (await import("/src/store/useSettingsStore.ts"))
            .useSettingsStore;
          store.setState((state) => ({
            config: {
              ...state.config,
              storage: { ...state.config.storage, ...value },
            },
          }));
        }, patch);
      const samePaths = () =>
        page.evaluate(() =>
          [...document.querySelectorAll(".canvas-generation-edge-flow")].every(
            (group) =>
              [...group.querySelectorAll("path")].every(
                (path) =>
                  path.getAttribute("d") ===
                  group.parentElement
                    .querySelector(".react-flow__edge-path")
                    .getAttribute("d"),
              ),
          ),
        );
      for (const edgeStyle of ["default", "step", "smoothstep", "animated"]) {
        await settings({ edgeStyle });
        await page.waitForTimeout(60);
        assert.equal(
          await samePaths(),
          true,
          `${edgeStyle}: flow must match the base line`,
        );
      }
      await settings({ edgeStyle: "default" });
      const sample = (milliseconds) =>
        page.evaluate((time) => {
          const core = document.querySelector(
            ".canvas-generation-edge-flow__core",
          );
          const animation = core.getAnimations()[0];
          animation.pause();
          animation.currentTime = time;
          const style = getComputedStyle(core);
          return {
            offset: Number.parseFloat(style.strokeDashoffset),
            opacity: Number(style.opacity),
            duration: animation.effect.getTiming().duration,
          };
        }, milliseconds);
      const start = await sample(200);
      const end = await sample(1200);
      assert.equal(start.duration, 5000);
      assert.ok(
        end.offset < start.offset,
        "negative dash offset moves toward the path target",
      );
      assert.equal((await sample(3000)).opacity, 0, "rest between sweeps");
      assert.equal(
        (await sample(5200)).opacity,
        1,
        "repeat in next five-second cycle",
      );
      const pathBefore = await flows
        .first()
        .locator("path")
        .first()
        .getAttribute("d");
      await page.evaluate(async (id) => {
        const store = (await import("/src/store/useCanvasStore.ts"))
          .useCanvasStore;
        store
          .getState()
          .setNodePositions([{ id, position: { x: 230, y: 150 } }]);
      }, ids.first);
      await page.waitForFunction(
        (before) =>
          document
            .querySelector(".canvas-generation-edge-flow path")
            ?.getAttribute("d") !== before,
        pathBefore,
      );
      assert.equal(
        await samePaths(),
        true,
        "moving endpoints must retain aligned flow geometry",
      );
      const sourceNode = page.locator(
        `.react-flow__node[data-id="${ids.first}"]`,
      );
      const dragBounds = await sourceNode.boundingBox();
      assert.ok(dragBounds);
      await page.mouse.move(dragBounds.x + 30, dragBounds.y + 30);
      await page.mouse.down();
      await page.mouse.move(dragBounds.x + 85, dragBounds.y + 65, { steps: 8 });
      assert.equal(
        await flows.count(),
        3,
        "dragging keeps the generating connections visible",
      );
      assert.equal(await samePaths(), true, "flow follows live node dragging");
      await page.mouse.up();
      const animationTime = await flows
        .first()
        .locator(".canvas-generation-edge-flow__core")
        .evaluate((el) => el.getAnimations()[0].currentTime);
      const viewport = page.locator(".react-flow__viewport");
      const readViewport = () =>
        viewport.evaluate((element) => {
          const {
            m41: x,
            m42: y,
            m11: zoom,
          } = new DOMMatrixReadOnly(getComputedStyle(element).transform);
          return { x, y, zoom };
        });
      const beforePan = await readViewport();
      await page.mouse.move(850, 250);
      await page.mouse.wheel(0, 120);
      await page.waitForFunction(
        (y) =>
          new DOMMatrixReadOnly(
            getComputedStyle(document.querySelector(".react-flow__viewport"))
              .transform,
          ).m42 < y,
        beforePan.y,
      );
      const afterPan = await readViewport();
      assert.equal(afterPan.x, beforePan.x, "wheel pans vertically only");
      assert.equal(afterPan.zoom, beforePan.zoom, "wheel alone does not zoom");
      await page.mouse.wheel(0, -120);
      await page.waitForFunction(
        (y) =>
          new DOMMatrixReadOnly(
            getComputedStyle(document.querySelector(".react-flow__viewport"))
              .transform,
          ).m42 > y,
        afterPan.y,
      );
      await page.keyboard.down("Control");
      try {
        await page.mouse.wheel(0, -120);
        await page.waitForFunction(
          (zoom) =>
            new DOMMatrixReadOnly(
              getComputedStyle(document.querySelector(".react-flow__viewport"))
                .transform,
            ).m11 > zoom,
          afterPan.zoom,
        );
      } finally {
        await page.keyboard.up("Control");
      }
      assert.equal(await samePaths(), true);
      assert.equal(
        await flows
          .first()
          .locator(".canvas-generation-edge-flow__core")
          .evaluate((el) => el.getAnimations()[0].currentTime),
        animationTime,
        "canvas zoom must not recreate the running effect",
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(
        await flows.first().evaluate((el) => getComputedStyle(el).display),
        "none",
      );
      await page.emulateMedia({ reducedMotion: "no-preference" });
      for (const themeMode of ["light", "dark"]) {
        await settings({ themeMode });
        await page.waitForTimeout(250);
        if (process.env.BROWSER_TEST_ARTIFACT_DIR) {
          await mkdir(process.env.BROWSER_TEST_ARTIFACT_DIR, {
            recursive: true,
          });
          await page.evaluate(() => {
            for (const el of document.querySelectorAll(
              ".canvas-generation-edge-flow path, .canvas-generation-edge-flow circle",
            )) {
              const animation = el.getAnimations()[0];
              animation.pause();
              animation.currentTime = 700;
            }
          });
          await page.screenshot({
            path: `${process.env.BROWSER_TEST_ARTIFACT_DIR}/generation-flow-${themeMode}.png`,
          });
        }
      }
      await settings({ canvasPerformanceMode: "performance" });
      await flows.first().waitFor({ state: "detached" });
      await settings({
        canvasPerformanceMode: "quality",
        canvasEdgesEnabled: false,
      });
      assert.equal(await flows.count(), 0);
      await settings({ canvasEdgesEnabled: true });
      await flows.first().waitFor();
      for (const status of ["done", "error", "idle", "queued"]) {
        await page.evaluate(
          async ({ id, status }) =>
            (await import("/src/store/useCanvasStore.ts")).useCanvasStore
              .getState()
              .updateNodeData(id, { status }),
          { id: ids.target, status },
        );
        await flows.first().waitFor({ state: "detached" });
        assert.equal(await flows.count(), 0);
      }
      assert.equal(
        await page.evaluate(async () =>
          (await import("/src/store/useCanvasStore.ts")).useCanvasStore
            .getState()
            .edges.some(
              (edge) => edge.data?.canvasGenerationFlow !== undefined,
            ),
        ),
        false,
        "render state must not enter persisted graph",
      );
    }),
);

test(
  "image results retain titles and content across copying, deletion and undo, with readable model options",
  browserOptions,
  () =>
    withCanvas(async (page) => {
      const names = [
        "Seedream 5 Pro",
        "Seedream 5 Pro - Architecture Design Ultra High Resolution",
        "VeryLongUnbrokenModelNameForCheckingUnintentionalEllipsis1234567890",
      ];
      const custom = [
        ["gemini-nano-banana-3", "Aicost"],
        ["Custom" + names[2], "LongProviderNameWithNoSpaces"],
      ];
      const ids = await page.evaluate(
        async ({ names, custom }) => {
          const { useSettingsStore } =
            await import("/src/store/useSettingsStore.ts");
          const { normalizeConfig } =
            await import("/src/store/settingsConfig.ts");
          useSettingsStore.setState({
            config: normalizeConfig({
              providerProfiles: custom.map(([, name], i) => ({
                id: "provider-" + i,
                name,
                baseUrl: "https://relay.example.test/v1",
                protocol: "openai-compatible",
                authMode: "bearer",
                enabled: true,
              })),
              providerApiKeys: {
                "provider-0": "fixture",
                "provider-1": "fixture",
              },
              modelEntries: custom.map(([modelId], i) => ({
                id: "entry-" + i,
                providerProfileId: "provider-" + i,
                modelId,
                category: "image",
                status: "available",
                source: "manual",
                enabled: true,
              })),
            }),
          });
          const canvas = (
            await import("/src/store/useCanvasStore.ts")
          ).useCanvasStore.getState();
          const runtime =
            await import("/src/features/officialGeneration/runtime.ts");
          runtime.setOfficialGenerationRuntime({
            preferences: {
              platformEnabled: true,
              userEnabled: true,
              effectiveEnabled: true,
            },
            models: names.map((name, i) => ({
              name,
              id: "m" + i,
              prices: { "1K": 1, "2K": 5, "4K": 10 },
              supportsEdit: true,
              supportsReferences: true,
              parameterTemplate: "generic",
            })),
          });
          const source = canvas.addNodeByType(
            "generateNode",
            { x: 200, y: 120 },
            "exact",
          );
          const preview = canvas.addNodeByType(
            "generatedPreviewNode",
            { x: 670, y: 100 },
            "exact",
          );
          const result = {
            imageUrl: document.createElement("canvas").toDataURL(),
            status: "done",
            prompt: "一只橘猫，白色背景",
            model: "official:m0",
            imageAsset: {
              relativePath: "cloud-assets/test",
              fileName: "official-00000-1111.png",
              assetId: "test",
            },
          };
          canvas.updateNodeData(source, result);
          canvas.updateNodeData(preview, {
            ...result,
            taskId: "task",
            sourceGenerateNodeId: source,
            resultDisplay: "inline",
          });
          canvas.selectNode(source);
          return { source, preview };
        },
        { names, custom },
      );
      // The floating toolbar shares the node's data-id and has different bounds.
      const source = page.locator(`.react-flow__node[data-id="${ids.source}"]`);
      await source.getByText("一只橘猫", { exact: true }).waitFor();
      const menu = page.getByRole("button", { name: "选择图像模型和服务商" });
      for (const width of [1400, 390]) {
        await page.setViewportSize({ width, height: 850 });
        // Resizing can unmount an offscreen node before the next layout pass.
        // Center it from canvas coordinates without measuring a detached element.
        await page.evaluate(async (sourceId) => {
          const store = (await import("/src/store/useCanvasStore.ts"))
            .useCanvasStore;
          const viewport = document.querySelector(".react-flow__viewport");
          const transform = new DOMMatrix(getComputedStyle(viewport).transform);
          store.setState(({ nodes }) => ({
            nodes: nodes.map((node) =>
              node.id === sourceId
                ? {
                    ...node,
                    position: {
                      x:
                        (window.innerWidth / 2 - transform.e) / transform.a -
                        node.width / 2,
                      y: (110 - transform.f) / transform.d,
                    },
                  }
                : node,
            ),
          }));
        }, ids.source);
        await source.waitFor();
        const currentName = menu.getByText(names[0], { exact: true });
        assert.ok(
          await currentName.evaluate(
            (element) =>
              element.scrollWidth <= element.clientWidth + 1 &&
              element.scrollHeight <= element.clientHeight + 1,
          ),
        );
        await menu.click();
        const list = page.getByRole("listbox", {
          name: "选择图像模型和服务商",
        });
        await list.waitFor();
        for (const status of ["正常", "有波动", "未成功"]) {
          await list.getByText(status, { exact: true }).waitFor();
        }
        for (const name of names) {
          const label = list.getByText(name, { exact: true });
          await label.waitFor();
          assert.ok(
            await label.evaluate((element) => {
              const rect = element.getBoundingClientRect();
              return (
                element.clientWidth > 0 &&
                element.scrollWidth <= element.clientWidth + 1 &&
                element.scrollHeight <= element.clientHeight + 1 &&
                rect.left >= 0 &&
                rect.right <= window.innerWidth
              );
            }),
            name,
          );
        }
        for (const [model, provider] of custom) {
          await list.getByText(model, { exact: true }).waitFor();
          await list.getByText(provider, { exact: true }).click();
          for (const text of [model, provider]) {
            const label = menu.getByText(text, { exact: true });
            assert.ok(
              await label.evaluate(
                (el) =>
                  el.clientWidth > 0 &&
                  el.scrollWidth <= el.clientWidth + 1 &&
                  el.scrollHeight <= el.clientHeight + 1,
              ),
              `Clipped selected label at ${width}px: ${text}`,
            );
          }
          await menu.click();
        }
        await list.getByText(names[0], { exact: true }).click();
      }
      await page.setViewportSize({ width: 1400, height: 950 });
      const readNodes = () =>
        page.evaluate(async () =>
          (await import("/src/store/useCanvasStore.ts")).useCanvasStore
            .getState()
            .nodes.map((node) => ({
              id: node.id,
              type: node.type,
              selected: !!node.selected,
              image: !!node.data.imageUrl,
              assetId: node.data.imageAsset?.assetId,
              task: node.data.activeTaskId,
            })),
        );
      await page.keyboard.press("Control+c");
      await page.mouse.click(960, 530);
      assert.ok((await readNodes()).every((node) => !node.selected));
      await page.keyboard.press("Control+v");
      const pasted = await readNodes();
      assert.equal(pasted.length, 3);
      const copy = pasted.find((n) => n.selected);
      assert.ok(copy?.image);
      assert.equal(copy.assetId, "test");
      assert.equal(copy.task, null);
      await page.evaluate(
        async (source) =>
          (await import("/src/store/useCanvasStore.ts")).useCanvasStore
            .getState()
            .selectNode(source),
        ids.source,
      );
      await page.keyboard.press("Delete");
      assert.deepEqual(
        (await readNodes()).map((n) => n.id),
        [copy.id],
      );
      await page.keyboard.press("Control+z");
      assert.deepEqual(
        (await readNodes()).map((n) => n.id),
        [ids.source, ids.preview, copy.id],
      );
      assert.equal(
        await page.locator('[data-id="' + ids.preview + '"]').count(),
        0,
      );
    }),
);
