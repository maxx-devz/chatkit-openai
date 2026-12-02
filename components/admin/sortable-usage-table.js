"use client";

import { useMemo, useState } from "react";
import AiModelPicker from "./ai-model-picker";
import styles from "./sortable-usage-table.module.css";

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const pageSizes = ["10", "25", "50", "100"].map(value => ({ value, label: value }));

function compareValues(a, b, numeric, direction) {
  const missing = value => value == null || value === "" || (numeric && !Number.isFinite(Number(value)));
  if (missing(a)) return missing(b) ? 0 : 1;
  if (missing(b)) return -1;
  const difference = numeric ? Number(a) - Number(b) : collator.compare(String(a), String(b));
  return direction === "ascending" ? difference : -difference;
}

export default function SortableUsageTable({ caption, columns, rows, defaultSort, newestKey, rowKey }) {
  const [sort, setSort] = useState(defaultSort);
  const [size, setSize] = useState("10");
  const [page, setPage] = useState(1);
  const sorted = useMemo(() => {
    const column = columns.find(item => item.key === sort.key);
    return rows.map((row, index) => ({ row, index })).sort((a, b) => {
      const value = item => column.value ? column.value(item.row) : item.row[column.key];
      return compareValues(value(a), value(b), column.numeric, sort.direction)
        || (newestKey ? compareValues(a.row[newestKey], b.row[newestKey], false, "descending") : 0)
        || a.index - b.index;
    });
  }, [rows, columns, newestKey, sort]);
  const pageSize = Number(size);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const visiblePage = Math.min(page, pages);
  const offset = (visiblePage - 1) * pageSize;

  function sortBy(key) {
    setSort(current => ({ key, direction: current.key === key && current.direction === "ascending" ? "descending" : "ascending" }));
    setPage(1);
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.scroll}>
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>{columns.map(column => (
              <th key={column.key} scope="col" aria-sort={sort.key === column.key ? sort.direction : undefined}>
                <button type="button" className={styles.sort} onClick={() => sortBy(column.key)}>
                  {column.label}
                  <span aria-hidden="true">{sort.key !== column.key ? "↕" : sort.direction === "ascending" ? "↑" : "↓"}</span>
                </button>
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {sorted.slice(offset, offset + pageSize).map(({ row, index }) => (
              <tr key={rowKey ? rowKey(row) : index}>{columns.map(column => {
                const value = column.value ? column.value(row) : row[column.key];
                return <td key={column.key}>{column.format ? column.format(value, row) : value ?? "Not recorded"}</td>;
              })}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.footer}>
        <div className={styles.rows}>
          <AiModelPicker label="Rows per page" value={size} options={pageSizes} onChange={value => {
            setSize(value);
            setPage(1);
          }} />
        </div>
        <span className={styles.range}>
          {rows.length ? `${offset + 1}–${Math.min(offset + pageSize, rows.length)} of ${rows.length}` : "0 rows"}
        </span>
        <div className={styles.pages} role="group" aria-label={`${caption} pages`}>
          <button type="button" disabled={visiblePage === 1} onClick={() => setPage(visiblePage - 1)}>Previous</button>
          <span>Page {visiblePage} of {pages}</span>
          <button type="button" disabled={visiblePage === pages} onClick={() => setPage(visiblePage + 1)}>Next</button>
        </div>
      </div>
    </div>
  );
}
