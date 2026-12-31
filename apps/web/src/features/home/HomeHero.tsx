import { Plus, FolderOpen, Maximize } from "lucide-react";
import type { SiteConfigDocument } from "@ai-canvas-cloud/contracts/site-config";
import { FALLBACK_SITE_CONFIG } from "@/api/siteConfig";
import { tools, type Launch } from "./homeActions";
import s from "./HomePage.module.css";
import day from "./art/morning.webp";
import night from "./art/evening.webp";
import phoneDay from "./art/mobile-day.webp";
import phoneNight from "./art/mobile-night.webp";
import title from "./art/ask.webp";
import picture from "./art/picture.webp";
import movie from "./art/movie.webp";
import pano from "./art/pano.webp";
import writing from "./art/writing.webp";

export function HomeBackground({ dark }: { dark: boolean }) {
  return (
    <div className={s.land} aria-hidden="true">
      <picture>
        <source
          media="(max-width:660px)"
          srcSet={dark ? phoneNight : phoneDay}
        />
        <img fetchPriority="high" src={dark ? night : day} alt="" />
      </picture>
      <svg
        className={s.sparks}
        viewBox="0 0 1200 460"
        preserveAspectRatio="none"
      >
        {[0, 1].map((n) => (
          <g key={n}>
            {Array.from({ length: 26 }, (_, j) => {
              const i = 2 * j + n;
              return (
                <circle
                  key={i}
                  cx={(i * 137.41) % 1200}
                  cy={(i * i * 13.7 + 7) % 208}
                  r={0.55 + (i % 7) * 0.12}
                />
              );
            })}
          </g>
        ))}
      </svg>
    </div>
  );
}

export function HomeHeadline({ headline }: { headline: string }) {
  if (
    headline === FALLBACK_SITE_CONFIG.config.home.headline ||
    headline === "今天，想创作什么？"
  ) {
    return <img src={title} alt="今天，想创作什么？" />;
  }
  return headline;
}

export function HomeHero({
  home,
  create,
  projects,
  cover,
  busy,
}: {
  home: SiteConfigDocument["home"];
  create: (launch: Launch) => void;
  projects: () => void;
  cover: () => void;
  busy: boolean;
}) {
  const defaults = FALLBACK_SITE_CONFIG.config.home;
  return (
    <>
      <div className={s.hero}>
        <div className={s.intro}>
          <h1>
            <HomeHeadline headline={home.headline} />
          </h1>
          <div className={s.primary}>
            <button
              className={s.new}
              disabled={busy}
              onClick={() => create({ kind: "blank" })}
            >
              <Plus />
              {home.primaryActionLabel === defaults.primaryActionLabel
                ? "新建画布"
                : home.primaryActionLabel}
            </button>
            <button className={s.open} onClick={projects}>
              <FolderOpen />
              打开项目
            </button>
          </div>
        </div>
        <button
          className={s.focus}
          onClick={cover}
          aria-label="欣赏封面浮游之境"
        >
          <Maximize />
        </button>
      </div>
      <section aria-label="快速创作" className={s.launch}>
        {(["image", "video", "panorama", "split"] as const).map((kind) => (
          <button key={kind} disabled={busy} onClick={() => create({ kind })}>
            <img
              src={
                {
                  image: picture,
                  video: movie,
                  panorama: pano,
                  split: writing,
                }[kind]
              }
              alt=""
            />
            <span>{tools[kind].label}</span>
          </button>
        ))}
      </section>
    </>
  );
}
