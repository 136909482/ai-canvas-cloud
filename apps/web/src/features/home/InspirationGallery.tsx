import { useEffect, useRef } from "react";
import { X, ArrowUpRight } from "lucide-react";
import { examples, type HomeExample } from "./homeExamples";
import { useMasonryGrid } from "./useMasonryGrid";
import s from "./HomePage.module.css";
import day from "./art/morning.webp";
import night from "./art/evening.webp";

export function InspirationGallery({
  all,
  batch,
  open,
}: {
  all: boolean;
  batch: number;
  open: (example: HomeExample) => void;
}) {
  const items = all ? examples : examples.slice(batch * 4, batch * 4 + 4);
  const grid = useMasonryGrid(all ? examples : null);
  return (
    <div
      ref={grid}
      className={all ? s.art + " " + s.masonry : s.art}
      aria-live="polite"
    >
      {items.map((item, i) => (
        <button
          key={item.id}
          aria-label={item.title}
          onClick={() => open(item)}
        >
          <img
            src={item.image}
            className={item.id === "coast" ? s.mare : undefined}
            loading={i < 4 ? "eager" : "lazy"}
            alt=""
          />
          <span>{item.title}</span>
        </button>
      ))}
    </div>
  );
}
export function InspirationDetail({
  item,
  dark,
  close,
  create,
}: {
  item: HomeExample | "cover";
  dark: boolean;
  close: () => void;
  create: (example: HomeExample) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={s.detail}
      ref={ref}
      aria-labelledby="inspiration-title"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <article data-cover={item === "cover"}>
        <button className={s.close} aria-label="关闭预览" onClick={close}>
          <X />
        </button>
        <img
          src={item === "cover" ? (dark ? night : day) : item.image}
          alt=""
        />
        <div>
          <h2 id="inspiration-title">
            {item === "cover" ? "浮游之境" : item.title}
          </h2>
          {item !== "cover" && (
            <>
              <p>{item.prompt}</p>
              <button onClick={() => create(item)}>
                用此提示词创作
                <ArrowUpRight />
              </button>
            </>
          )}
        </div>
      </article>
    </dialog>
  );
}
