"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./ai-model-controls.module.css";

// A single-select combobox with keyboard navigation and optional model search.
export default function AiModelPicker({ label, value, options, onChange, disabled, searchable = false }) {
  const id = useId(), root = useRef(null), trigger = useRef(null), search = useRef(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [active, setActive] = useState(0);
  const selected = options.find(option => option.value === value);
  const visible = options.filter(option => `${option.label} ${option.value}`.toLowerCase().includes(query.toLowerCase()));
  const listId = `${id}-list`, optionId = index => `${id}-option-${index}`;

  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    if (searchable) search.current?.focus();
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, searchable]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, id]);

  function close() { setOpen(false); trigger.current?.focus(); }
  function choose(option) {
    if (!option || option.disabled || disabled) return;
    onChange(option.value);
    close();
  }
  function show() {
    if (disabled) return;
    setQuery("");
    const current = options.findIndex(option => option.value === value && !option.disabled);
    setActive(current >= 0 ? current : Math.max(0, options.findIndex(option => !option.disabled)));
    setOpen(true);
  }
  function keyDown(event) {
    if (disabled) return;
    if (event.key === "Escape" && open) { event.preventDefault(); close(); return; }
    if (event.key === "Tab") { setOpen(false); return; }
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault(); show(); return;
    }
    if (!open) return;
    if (event.key === "Enter" || (!searchable && event.key === " ")) {
      event.preventDefault(); choose(visible[active]); return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const enabled = visible.map((option, index) => option.disabled ? -1 : index).filter(index => index >= 0);
      const current = enabled.indexOf(active);
      const index = event.key === "Home" ? 0 : event.key === "End" ? enabled.length - 1
        : (current + (event.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length;
      if (enabled.length) setActive(enabled[index]);
    }
  }

  return <div className={styles.picker} ref={root} onKeyDown={keyDown} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <span className={styles.label} id={`${id}-label`}>{label}</span>
    <button type="button" className={styles.trigger} ref={trigger} disabled={disabled}
      role="combobox" aria-labelledby={`${id}-label ${id}-value`} aria-haspopup="listbox"
      aria-expanded={open && !disabled} aria-controls={listId}
      aria-activedescendant={!searchable && open && visible[active] ? optionId(active) : undefined}
      onClick={() => open ? close() : show()}>
      <span id={`${id}-value`}>{selected?.label || value || "Choose a model"}</span>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
    </button>
    {open && !disabled && <div className={styles.menu}>
      {searchable && <input ref={search} className={styles.search} type="search" value={query}
        placeholder="Search model name or ID" aria-label={`Search ${label.toLowerCase()}`}
        role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={visible[active] ? optionId(active) : undefined}
        onChange={event => { setQuery(event.target.value); setActive(0); }} />}
      <ul id={listId} role="listbox" aria-labelledby={`${id}-label`} className={styles.options}>
        {visible.map((option, index) => <li key={option.value} id={optionId(index)} role="option"
          aria-selected={option.value === value} aria-disabled={Boolean(option.disabled)}
          data-active={index === active} className={styles.option}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
          <span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
          {option.value === value && <span aria-hidden="true">✓</span>}
        </li>)}
      </ul>
      {!visible.length && <p className={styles.empty}>No matching models.</p>}
    </div>}
  </div>;
}
