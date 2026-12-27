import assert from "node:assert/strict";
import test from "node:test";
import { buildDownloadFileName } from "@/utils/downloadFileName";
import {
  generatedImageName,
  summarizeImagePrompt,
} from "./generatedImageTitle";

test("local image titles prefer a subject and omit instructions, reference tags and rendering flags", () => {
  for (const [prompt, expected] of [
    ["一只橘猫", "一只橘猫"],
    ["请帮我生成一张雨中的街道，电影级光影，16:9", "雨中的街道"],
    ["高清，8K，参考图1，现代客厅 --ar 16:9", "现代客厅"],
    ["@图片1 画一幅水彩风景画。负面提示词：模糊", "水彩风景画"],
    ["室内摄影\n主体：北欧风客厅\n光线：黄昏", "北欧风客厅"],
    ["设计师在画室里", "设计师在画室里"],
    ["https://example.invalid/image?token=test，画面里的猫", "画面里的猫"],
    ["Please draw a picture of a ginger cat, 4K --style raw", "a ginger cat"],
    [" 16:9，4K，--seed 123 ", ""],
    [null, ""],
  ] as const)
    assert.equal(summarizeImagePrompt(prompt), expected, String(prompt));
  assert.equal(Array.from(summarizeImagePrompt("猫".repeat(50))).length, 18);
  assert.equal(
    buildDownloadFileName({
      preferredImageName: summarizeImagePrompt("一只橘猫"),
      extension: "png",
    }),
    "一只橘猫.png",
  );
});

test("manual names win over a frozen result title and legacy images use their prompt", () => {
  const image = { prompt: "新的提示词", generatedImageTitle: "橘猫" };
  assert.equal(generatedImageName(image), "橘猫");
  assert.equal(
    generatedImageName({ ...image, customImageName: " 小花 " }),
    "小花",
  );
  assert.equal(generatedImageName({ prompt: "一只橘猫，白底" }), "一只橘猫");
  assert.equal(generatedImageName({ ...image, model: "manual-edit" }), "");
  assert.equal(
    generatedImageName({
      prompt: "4K",
      imageAsset: { fileName: "official-opaque.png" },
    }),
    "生成图片",
  );
});
