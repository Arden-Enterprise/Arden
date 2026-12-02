import { useState } from "react";
import { pageCountFor } from "./IslandPagination";

const pageSize = 10 as const;

/** Page the filtered list, returning to the first page when its query or scope changes. */
export function useListPage<T>(items: readonly T[], resetKey: string) {
  const [position, setPosition] = useState({ resetKey, page: 1 });
  if (position.resetKey !== resetKey) setPosition({ resetKey, page: 1 });
  const total = items.length;
  const page = position.resetKey === resetKey ? Math.min(position.page, pageCountFor(total, pageSize)) : 1;
  const onPage = (next: number) => setPosition({ resetKey, page: next });
  return {
    visible: items.slice((page - 1) * pageSize, page * pageSize),
    transitionKey: `${resetKey}:${page}`,
    pager: { page, total, pageSize, onPage },
  };
}
