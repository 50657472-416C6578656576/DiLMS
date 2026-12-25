import { useState } from "react";
import { createPortal } from "react-dom";
import { BookMarked, Copy, ListChecks, Plus } from "lucide-react";
import { Refresh, useResource } from "../drafts/shared";
import { Heading, Message, Modal, useStudio } from "../studio";
import type { Lesson, Room } from "../types";
import { Catalog } from "./Catalog";
import { Editor, type Editing } from "./Editor";
import { Review, type ReviewProps } from "./Review";
import {
  fromRoom,
  itemRef,
  type Item,
  type Selection,
  type Summary,
} from "./shared";
import "./style.css";

type ButtonProps = { room: Room; blockId?: number; onApplied: () => void };
type Snapshot = { selection: Selection; lesson: Lesson };

export function LibraryButton({ room, blockId, onApplied }: ButtonProps) {
  const { state } = useStudio();
  const [snapshot, open] = useState<Snapshot>();
  if (!state.me.teacher || !room.material_id) return null;
  return (
    <>
      <button
        className="cr-button"
        type="button"
        aria-haspopup="dialog"
        onClick={() =>
          open({ selection: fromRoom(room, blockId), lesson: room.lesson })
        }
      >
        {blockId ? (
          <>
            <Copy size={16} />
            Копировать
          </>
        ) : (
          <>
            <BookMarked size={16} />
            Библиотека
          </>
        )}
      </button>
      {snapshot &&
        createPortal(
          <Workspace
            context={{
              ...snapshot,
              blockId,
              onApplied,
              exit: () => open(undefined),
            }}
          />,
          document.body,
        )}
    </>
  );
}

export default function Library() {
  const { state } = useStudio();
  return state.me.teacher ? <Workspace /> : null;
}

function StoredReview({ id, ...props }: ReviewProps & { id: number }) {
  const {
    data: item,
    loading,
    error,
    reload,
  } = useResource<Item>("library/" + id);
  if (!item)
    return (
      <Modal title="Просмотр материала" onClose={props.close}>
        <div className="ui-form">
          <Message error={error} />
          <Refresh loading={loading} reload={reload} label="Повторить" />
        </div>
      </Modal>
    );
  return (
    <Review
      {...props}
      item={item}
      selection={{
        blocks: item.blocks,
        source: { ...itemRef(item), indices: item.blocks.map((_, i) => i) },
      }}
    />
  );
}

type Screen =
  { detail: number } | { editing: Editing } | { selection: Selection };
function Workspace({
  context,
}: {
  context?: Omit<ButtonProps, "room"> & Snapshot & { exit: () => void };
}) {
  const { notify, refresh } = useStudio();
  const { data, error, loading, reload } = useResource<{ items: Summary[] }>(
    "library",
  );
  const [screen, setScreen] = useState<Screen | undefined>(() =>
    context?.blockId ? { selection: context.selection } : undefined,
  );
  const close = () => {
    if (context?.blockId) context.exit();
    else setScreen(undefined);
  };
  function updated(message: string) {
    notify(message);
    close();
    if (!context?.blockId) void reload();
  }
  const actions: ReviewProps = {
    lesson: context?.lesson,
    close,
    edit: (editing) => setScreen({ editing }),
    deleted: () => updated("Материал удалён из библиотеки"),
    applied: () => {
      notify("Блоки добавлены в урок и пока скрыты");
      if (context) {
        context.exit();
        context.onApplied();
      } else close();
      void refresh();
    },
  };
  const dialog =
    screen &&
    ("editing" in screen ? (
      <Editor
        {...screen.editing}
        close={close}
        saved={() => updated("Материал сохранён в библиотеке")}
      />
    ) : "detail" in screen ? (
      <StoredReview id={screen.detail} {...actions} />
    ) : (
      <Review selection={screen.selection} {...actions} />
    ));
  const catalog = (
    <Catalog
      items={data?.items}
      error={error}
      loading={loading}
      reload={reload}
      choose={(detail) => setScreen({ detail })}
    />
  );
  if (context)
    return (
      dialog ?? (
        <Modal title="Библиотека" onClose={context.exit}>
          <div className="ui-form lib-dialog">
            <button
              className="ui-btn ui-soft"
              type="button"
              onClick={() => setScreen({ selection: context.selection })}
            >
              <ListChecks />
              Выбрать блоки урока
            </button>
            {catalog}
          </div>
        </Modal>
      )
    );
  return (
    <>
      <Heading title="Библиотека">
        <button
          type="button"
          className="ui-btn"
          onClick={() => setScreen({ editing: {} })}
        >
          <Plus />
          Новый материал
        </button>
      </Heading>
      <section className="ui-card ui-form">{catalog}</section>
      {dialog}
    </>
  );
}
