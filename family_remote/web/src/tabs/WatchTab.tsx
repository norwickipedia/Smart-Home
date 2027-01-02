import { useState } from "react";
import { ShowsTab } from "./ShowsTab";
import { SportsTab } from "./SportsTab";

type Sub = "shows" | "sports";

/** The Shows tab: TV and movies, with Sports as a second page at the top. */
export function WatchTab() {
  const [sub, setSub] = useState<Sub>(() => (localStorage.getItem("fr:watchSub") === "sports" ? "sports" : "shows"));
  const pick = (s: Sub) => {
    localStorage.setItem("fr:watchSub", s);
    setSub(s);
  };
  return (
    <>
      <div className="segmented subtabs" role="tablist" aria-label="Shows or Sports">
        <button role="tab" aria-selected={sub === "shows"} className={sub === "shows" ? "active" : ""} onClick={() => pick("shows")}>
          Shows
        </button>
        <button role="tab" aria-selected={sub === "sports"} className={sub === "sports" ? "active" : ""} onClick={() => pick("sports")}>
          Sports
        </button>
      </div>
      {sub === "shows" ? <ShowsTab /> : <SportsTab />}
    </>
  );
}
