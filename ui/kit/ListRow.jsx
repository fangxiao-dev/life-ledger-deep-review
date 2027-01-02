import React from "react";
import { Button } from "react-aria-components";
import "./android.css";

export function ListRow({ icon, title, meta, value, onPress }) {
  const body = (
    <>
      {icon && <span className="kit-icon-chip" aria-hidden="true">{icon}</span>}
      <span className="kit-row-main">
        <span className="kit-row-title">{title}</span>
        {meta && <span className="kit-row-meta">{meta}</span>}
      </span>
      {value && <span className="kit-row-value">{value}</span>}
    </>
  );
  return onPress
    ? <Button className="kit-row" data-kit="row" onPress={onPress}>{body}</Button>
    : <div className="kit-row" data-kit="row">{body}</div>;
}
