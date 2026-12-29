import dream from "./art/work0.webp";
import valley from "./art/work1.webp";
import coast from "./art/mare.webp";
import fish from "./art/scarlet.webp";
import tide from "./art/work4.webp";
import letters from "./art/work5.webp";
import summit from "./art/summit.webp";
import print from "./art/work3.webp";

export const examples = [
  {
    id: "dream",
    title: "深海入梦",
    image: dream,
    prompt:
      "暖光照亮闭眼的人像，蓝色水母与发丝双重曝光，深蓝背景下细小的光点像一场正在消散的梦。",
  },
  {
    id: "valley",
    title: "液态金属",
    image: valley,
    prompt:
      "铜色金属扭结悬在山谷的镜面湖泊上方。落日的金色反光勾勒表面，远处群山层叠，电影感写实渲染。",
  },
  {
    id: "coast",
    title: "盛夏海岸",
    image: coast,
    prompt:
      "丝网印刷风格的意大利海岸旅行海报，蓝色海面上散落三艘白帆船。暖黄色太阳悬在群山之间，顶部用斜体衬线字写上 Mare。",
  },
  {
    id: "fish",
    title: "朱砂与银",
    image: fish,
    prompt:
      "朱砂红的水中，一尾银白斗鱼迎着光游动，鳍边透出细微的橙红色，微距摄影，画面留白。",
  },
  {
    id: "tide",
    title: "潮汐之外",
    image: tide,
    prompt:
      "傍晚的海岸上，巨大的紫色水母飘在空中，礁石间有一个仰望天空的身影。逆光，柔和薄雾，梦幻色调。",
  },
  {
    id: "letters",
    title: "立体字体海报",
    image: letters,
    prompt:
      "荧光黄色纸面上，用超大黑体排出 LOOP，让光滑的蓝色金属雕塑穿插在字母之间。平面设计与三维渲染的结合。",
  },
  {
    id: "summit",
    title: "云端漫游",
    image: summit,
    prompt:
      "镜头从山顶的背影缓慢拉远，晨光穿过粉橙色云海，云层从画面右侧流向左侧，人物静静看向远方。",
  },
  {
    id: "print",
    title: "蓝晒海报",
    image: print,
    prompt:
      "米白纹理纸上，用宝蓝色单色套印水母，保留细腻触须，搭配大号衬线标题 Drift 和精致的海洋研究展览排版。",
  },
] as const;
export type HomeExample = (typeof examples)[number];
