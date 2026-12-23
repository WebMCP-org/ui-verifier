import { createContext, memo, Profiler, useContext, useState } from "react";
import { createRoot } from "react-dom/client";
import { selectTenant } from "./selection.ts";

declare const __PROFILE__: boolean;
declare global {
  interface Window {
    commits?: { id: string; phase: string; duration: number; time: number }[];
  }
}
if (__PROFILE__) window.commits = [];
function capture(
  id: string,
  phase: string,
  duration: number,
  _base: number,
  _start: number,
  time: number,
) {
  window.commits?.push({ id, phase, duration, time });
}
const broad = location.search === "?base";
const rows = Array.from(
  { length: 100 },
  (_, i) => (i % 2 ? "Birch " : "Atlas ") + String(i + 1).padStart(3, "0"),
);
const Tenant = createContext<ReturnType<typeof selectTenant>>("");
function useTenant() {
  const selected = useContext(Tenant);
  return typeof selected === "string" ? selected : selected.tenant;
}

const Sidebar = memo(function Sidebar() {
  const node = <aside>{useTenant()}</aside>;
  return __PROFILE__ ? (
    <Profiler id="sidebar" onRender={capture}>
      {node}
    </Profiler>
  ) : (
    node
  );
});

const Row = memo(function Row({ name, choose }: { name: string; choose: (id: string) => void }) {
  const label = useTenant() + " / " + name;
  const node = (
    <li>
      <button type="button" onClick={() => choose(label)}>
        {label}
      </button>
    </li>
  );
  return __PROFILE__ ? (
    <Profiler id={"row:" + name} onRender={capture}>
      {node}
    </Profiler>
  ) : (
    node
  );
});

function SearchPage() {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const names = rows.filter((name) => name.toLowerCase().includes(query.toLowerCase()));
  const input = (
    <input
      type="search"
      aria-label="Filter workspaces"
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          document.querySelector<HTMLButtonElement>("li button")?.focus();
        }
      }}
    />
  );
  const list = (
    <ul>
      {names.map((name) => (
        <Row key={name} name={name} choose={setSelected} />
      ))}
    </ul>
  );
  return (
    <Tenant.Provider value={selectTenant({ tenant: "Harbor", query }, broad)}>
      <Sidebar />
      {__PROFILE__ ? (
        <Profiler id="input" onRender={capture}>
          {input}
        </Profiler>
      ) : (
        input
      )}
      <output>{selected}</output>
      {__PROFILE__ ? (
        <Profiler id="list" onRender={capture}>
          {list}
        </Profiler>
      ) : (
        list
      )}
    </Tenant.Provider>
  );
}
createRoot(document.getElementById("search")!).render(<SearchPage />);
