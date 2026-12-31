import { ArrowLeft } from "lucide-react";
import home from "@/features/home/HomePage.module.css";
import { useMasonryGrid } from "@/features/home/useMasonryGrid";
import s from "./CommunityBrowsePage.module.css";

const ratios = ["3 / 2", "3 / 4", "2 / 3", "4 / 5", "1", "3 / 2"];

export function CommunitySkeleton({ goHome }: { goHome?: () => void }) {
  const grid = useMasonryGrid(ratios);
  return (
    <>
      {goHome && (
        <div className={s.toolbar}>
          <button className={home.back} onClick={goHome} aria-label="返回首页">
            <ArrowLeft />
            <span>返回首页</span>
          </button>
          <h1>社区灵感</h1>
          <div className={s.searchPlaceholder} aria-hidden="true" />
        </div>
      )}
      <div
        className={home.masonry}
        ref={grid}
        role="status"
        aria-label="正在加载作品"
      >
        {ratios.map((aspectRatio, index) => (
          <div key={index} className={s.placeholder} aria-hidden="true">
            <div style={{ aspectRatio }} />
          </div>
        ))}
      </div>
    </>
  );
}
