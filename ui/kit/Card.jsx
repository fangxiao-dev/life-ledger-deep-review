// Android surface card with an optional one-line header; with onPress the whole card is one button.
import React from "react";
import { Button } from "react-aria-components";
import "./android.css";

export function Card({ icon, title, meta, onPress, label, children }) {
  const body = (
    <>
      {title && (
        <span className="kit-card-head">
          {icon && <span className="kit-icon-chip" aria-hidden="true">{icon}</span>}
          <span className="kit-card-title">{title}</span>
          {meta && <span className="kit-card-meta">{meta}</span>}
        </span>
      )}
      {children}
    </>
  );
  return onPress
    ? <Button className="kit-card" data-kit="card" aria-label={label} onPress={onPress}>{body}</Button>
    : <div className="kit-card" data-kit="card">{body}</div>;
}
