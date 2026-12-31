import { examples } from "../features/home/homeExamples";

const scenes = [
  [
    "把灵感，",
    "连成",
    "作品",
    "把参考图、提示词和生成结果放在同一张画布上。",
    "试试把这只水母，做成一张蓝晒海报。",
  ],
  [
    "没思路，",
    "先看",
    "灵感",
    "点开喜欢的作品，看看它的提示词怎么写。",
    "登录后，在精选灵感里就能用同款提示词起稿。",
  ],
  [
    "同一主题，",
    "换个",
    "风格",
    "同样画水母，试试梦幻逆光、双重曝光或蓝晒。",
    "切换示例，挑一组提示词带回画布。",
  ],
  [
    "换台电脑，",
    "接着",
    "创作",
    "画布会自动保存到云端，换台电脑也能继续。",
    "喜欢的图片，还能从个人资产库用到新项目里。",
  ],
];

const get = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const getArt = (id: string) => examples.find((item) => item.id === id)!;
const chapters = all("nav button");
const panels = all(".scene");
const styles = all("[data-style]");
const demo = get("#demo");
const detail = get<HTMLDialogElement>("#detail");
const invite = get<HTMLDialogElement>("#share-dialog");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const duration = 7500;
let current = 0;
let elapsed = 0;
let started = 0;
let playing = false;
let frame = 0;

function selectStyle(index: number) {
  const art = getArt(styles[index].dataset.style!);
  if (styles[index].getAttribute("aria-pressed") === "true") return;
  styles.forEach((item, i) =>
    item.setAttribute("aria-pressed", String(i === index)),
  );
  const preview = get<HTMLImageElement>(".variant-art img");
  preview.src = art.image;
  preview.alt = art.title;
  if (!motion.matches)
    preview.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 340 });
  get(".variant-art").dataset.art = art.id;
  get("#variant-title").textContent = art.title;
  get("#variant-prompt").textContent = art.prompt;
}

function showScene(index: number) {
  current = (index + scenes.length) % scenes.length;
  const [line, lead, accent, text, more] = scenes[current];
  get("#line").textContent = line;
  get("#lead").textContent = lead;
  get("#accent").textContent = accent;
  get("#desc").replaceChildren(text, document.createElement("br"), more);
  if (!motion.matches)
    get("#script").animate(
      [
        { opacity: 0, transform: "translateY(12px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 420 },
    );
  chapters.forEach((button, i) => {
    panels[i].hidden = i !== current;
    if (i === current) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
    button.style.removeProperty("--progress");
  });
  if (current === 2) selectStyle(0);
}

function setPlaying(next: boolean) {
  playing = next;
  get(".eyebrow span").textContent =
    playing || elapsed ? "示例演示 · 不消耗额度" : "AI 视觉创作平台";
  get(".page").classList.toggle("presenting", playing || elapsed > 0);
  get(".page").classList.toggle("paused", !playing && elapsed > 0);
  cancelAnimationFrame(frame);
  get("#demo use").setAttribute("href", playing ? "#pause" : "#play");
  get("#demo span").textContent = playing
    ? "暂停演示"
    : elapsed
      ? "继续演示"
      : "30 秒演示";
  if (playing) {
    started = performance.now() - elapsed;
    frame = requestAnimationFrame(tick);
  }
}

function tick(now: number) {
  elapsed = Math.max(0, now - started);
  if (elapsed >= duration * scenes.length) {
    elapsed = 0;
    chapters[current].style.removeProperty("--progress");
    setPlaying(false);
    return;
  }
  const index = Math.floor(elapsed / duration);
  if (index !== current) showScene(index);
  const progress = (elapsed % duration) / duration;
  chapters[current].style.setProperty("--progress", progress * 100 + "%");
  if (current === 2) selectStyle(Math.floor(progress * styles.length));
  frame = requestAnimationFrame(tick);
}

function go(index: number) {
  elapsed = 0;
  setPlaying(false);
  showScene(index);
}

demo.onclick = () => {
  if (!playing && !elapsed) showScene(0);
  setPlaying(!playing);
};
chapters.forEach((chapter, i) => (chapter.onclick = () => go(i)));
get("#prev").onclick = () => go(current - 1);
get("#next").onclick = () => go(current + 1);
styles.forEach(
  (item, i) =>
    (item.onclick = () => {
      setPlaying(false);
      selectStyle(i);
    }),
);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && playing) setPlaying(false);
});
document.addEventListener("keydown", (event) => {
  if (
    detail.open ||
    invite.open ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  if (event.key === "ArrowRight") go(current + 1);
  if (event.key === "ArrowLeft") go(current - 1);
  if (event.code === "Space" && event.target === document.body) {
    event.preventDefault();
    demo.click();
  }
});

const stage = get(".stage");
let swipeStart: Touch | undefined;
stage.addEventListener(
  "touchstart",
  (e) => {
    swipeStart = e.touches.length === 1 ? e.touches[0] : undefined;
  },
  { passive: true },
);
stage.addEventListener("touchend", (e) => {
  if (!swipeStart) return;
  const dx = e.changedTouches[0].clientX - swipeStart.clientX;
  const dy = e.changedTouches[0].clientY - swipeStart.clientY;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5)
    go(current + (dx < 0 ? 1 : -1));
  swipeStart = undefined;
});

for (const item of all("[data-art]")) {
  const image = item.querySelector("img");
  if (image) image.src = getArt(item.dataset.art!).image;
  item.onclick = () => {
    setPlaying(false);
    const art = getArt(item.dataset.art!);
    const preview = get<HTMLImageElement>("#preview");
    preview.src = art.image;
    preview.alt = art.title;
    get("#art-title").textContent = art.title;
    get("#prompt").textContent = art.prompt;
    detail.showModal();
  };
}
get("#invite").onclick = get(".scan").onclick = () => {
  setPlaying(false);
  invite.showModal();
};
for (const dialog of [detail, invite]) {
  dialog.querySelector<HTMLElement>(".close")!.onclick = () => dialog.close();
  dialog.onclick = (e) => {
    const box = dialog.getBoundingClientRect();
    if (
      e.target === dialog &&
      (e.clientX < box.left ||
        e.clientX > box.right ||
        e.clientY < box.top ||
        e.clientY > box.bottom)
    )
      dialog.close();
  };
}

async function copy(button: HTMLElement, text: string) {
  if (button.dataset.copying) return;
  button.dataset.copying = "true";
  const original = button.lastChild!;
  const label = original.textContent;
  try {
    await navigator.clipboard.writeText(text);
    original.textContent = "已复制";
    setTimeout(() => {
      original.textContent = label;
      delete button.dataset.copying;
    }, 1600);
  } catch {
    delete button.dataset.copying;
    window.prompt("请手动复制以下内容", text);
  }
}
get("#copy-invite").onclick = () => {
  const url =
    location.origin === "https://canvas.aspilin.net"
      ? location.origin + location.pathname
      : "https://canvas.aspilin.net/";
  void copy(
    get("#copy-invite"),
    "给大家分享一个做海报的工具 AI Canvas。参考图、提示词和成品能放在同一张画布上，改稿时一眼就能对上。打开「精选灵感」，挑一张图试试自己的版本吧！ " +
      url,
  );
};
for (const button of all(".copy-prompt")) {
  button.onclick = () => {
    setPlaying(false);
    void copy(
      button,
      get(detail.open ? "#prompt" : "#variant-prompt").textContent!,
    );
  };
}

const full = get("#full");
full.hidden = !document.fullscreenEnabled;
full.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    full.hidden = true;
  }
};
document.addEventListener("fullscreenchange", () => {
  const active = !!document.fullscreenElement;
  full.title = active ? "退出全屏" : "全屏演示";
  full.setAttribute("aria-label", full.title);
  get("#full use").setAttribute("href", active ? "#shrink" : "#expand");
});
