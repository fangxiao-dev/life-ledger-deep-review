// Every kit component in its states. Buttons only change state on this page.
import React, { useRef, useState } from "react";
import { BottomSheet } from "../../ui/kit/BottomSheet.jsx";
import { Card } from "../../ui/kit/Card.jsx";
import { ConfirmDialog } from "../../ui/kit/ConfirmDialog.jsx";
import { Key } from "../../ui/kit/Key.jsx";
import { ListRow } from "../../ui/kit/ListRow.jsx";
import { Pill } from "../../ui/kit/Pill.jsx";
import { TabBar } from "../../ui/kit/TabBar.jsx";
import { AddButton } from "../../ui/kit/AddButton.jsx";
import { MOTION, haptic, runMotion } from "../../ui/kit/motion.js";
import { pending } from "./text.js";

const icon = d => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const CHECK = "M5 13l4 4L19 7";
const BACKSPACE = "M21 5H9l-6 7 6 7h12zM17 9l-5 6M12 9l5 6";
const NAV = [
  ["today", "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2"],
  ["money", "M3 6h18v12H3zM3 10h18"],
  ["history", "M4 5h16v15H4zM8 2v4M16 2v4M4 10h16"],
  ["habits", "M4 4h16v16H4zM8.5 12.2l2.4 2.4 4.8-5.2"],
];

function Keypad({ t }) {
  const [typed, setTyped] = useState("12" + t.decimal + "34");
  const press = value => () => setTyped(current => current + value);
  const digit = value => <Key key={value} onPress={press(value)}>{value}</Key>;
  const op = (value, label) => <Key variant="op" label={label} onPress={press(value)}>{value}</Key>;
  return (
    <>
      <output className="preview-amount">{typed}</output>
      <div className="preview-keypad">
        {["7", "8", "9"].map(digit)}
        <Key variant="op" label={t.backspace} onPress={() => setTyped(current => current.slice(0, -1))}>{icon(BACKSPACE)}</Key>
        {["4", "5", "6"].map(digit)}{op("+", t.plus)}
        {["1", "2", "3"].map(digit)}{op("−", t.minus)}
        {[t.decimal, "0", "00"].map(digit)}
        <Key variant="confirm" onPress={() => { setTyped(""); haptic(MOTION.keypad.commitHaptic); }}>{icon(CHECK)}<span>{t.save}</span></Key>
      </div>
    </>
  );
}

// Buttons for the motions no component triggers yet.
function Motions({ t }) {
  const sample = useRef(null);
  return (
    <>
      <div ref={sample} data-motion="sample"><Card>{t.body}</Card></div>
      <div className="preview-wrap">
        {["habit", "list", "push", "splash"].map(name => (
          <Pill key={name} onPress={() => runMotion(sample.current, name, name === "list" || name === "splash" ? "exit" : "enter")
            .forEach(animation => animation.finished.then(() => animation.cancel(), () => {}))}>{name}</Pill>
        ))}
      </div>
    </>
  );
}

export function ComponentsPage({ t }) {
  const [tab, setTab] = useState("today");
  const [done, setDone] = useState(true);
  const [other, setOther] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [presses, setPresses] = useState(0);
  const press = () => setPresses(count => count + 1);
  const navItems = NAV.map(([key, d], index) => ({ key, label: t.nav[index], icon: icon(d) }));
  return (
    <main className="preview-page">
      <header>
        <strong className="preview-badge">{t.badge}</strong>
        <h1>{t.page}</h1>
        <p>{t.presses} {presses}</p>
      </header>

      <h2>{t.card}</h2>
      <Card icon={icon(CHECK)} title={t.cardTitle} meta="1 / 2">{t.body}</Card>
      <Card title={t.cardPress} onPress={press}>{t.body}</Card>

      <h2>{t.row}</h2>
      <Card>
        <ListRow icon={icon(CHECK)} title={`${t.item} 1`} meta={t.meta} value={`12${t.decimal}34`} />
        <ListRow title={`${t.item} 2`} value={`5${t.decimal}00`} onPress={press} />
        <ListRow title={`${t.item} 3 ${t.body} ${t.body} ${t.body}`} meta={t.meta} value={`1234${t.decimal}00`} />
      </Card>

      <h2>{t.pill}</h2>
      <div className="preview-wrap">
        <Pill selected={done} onChange={setDone} icon={done ? icon(CHECK) : null}>{t.habit} A</Pill>
        <Pill selected={other} onChange={setOther} icon={other ? icon(CHECK) : null}>{t.habit} B</Pill>
        <Pill onPress={press}>{t.item} 1 ▾</Pill>
        <Pill isDisabled>{t.disabled}</Pill>
      </div>

      <h2>{t.key}</h2>
      <Keypad t={t} />

      <h2>+</h2>
      <AddButton label={t.add} onPress={press} />

      <h2>{t.tabbar}</h2>
      <TabBar label={t.navLabel} items={navItems} selected={tab} onSelect={setTab} add={{ label: t.add, onPress: () => setSheet(true) }} />

      <h2>{t.sheet}</h2>
      <Pill onPress={() => setSheet(true)}>{t.openSheet}</Pill>
      <BottomSheet open={sheet} onOpenChange={setSheet} title={t.add} closeLabel={t.close}>
        <Keypad t={t} />
      </BottomSheet>

      <h2>{t.confirm}</h2>
      <Pill onPress={() => setConfirm(true)}>{t.openConfirm}</Pill>
      <ConfirmDialog open={confirm} title={t.confirmTitle} body={t.confirmBody} confirm={t.ok} cancel={t.cancel}
        onConfirm={() => { press(); setConfirm(false); }} onCancel={() => setConfirm(false)} />

      <h2>{t.motion}</h2>
      <Motions t={t} />

      <h2>{t.pending}</h2>
      <ul className="preview-pending">{pending.map(line => <li key={line}>{line}</li>)}</ul>
    </main>
  );
}
