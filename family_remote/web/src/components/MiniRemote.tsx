import { tvKey } from "../api";
import { toast } from "../store";
import { Icon } from "./Icon";

const send = (key: string) => tvKey(key).catch((e) => toast((e as Error).message, "error"));

/** A small remote inside pop-up panels, e.g. to pick a streaming profile without leaving the show. */
export function MiniRemote() {
  return (
    <div className="mini-remote">
      <button className="round small" onClick={() => send("KEY_RETURN")} aria-label="Back">
        <Icon name="back" size={18} />
      </button>
      <div className="mini-dpad">
        <button className="up" onClick={() => send("KEY_UP")} aria-label="Up">
          <Icon name="up" size={20} />
        </button>
        <button className="left" onClick={() => send("KEY_LEFT")} aria-label="Left">
          <Icon name="left" size={20} />
        </button>
        <button className="ok" onClick={() => send("KEY_ENTER")} aria-label="OK">
          OK
        </button>
        <button className="right" onClick={() => send("KEY_RIGHT")} aria-label="Right">
          <Icon name="right" size={20} />
        </button>
        <button className="down" onClick={() => send("KEY_DOWN")} aria-label="Down">
          <Icon name="down" size={20} />
        </button>
      </div>
      <button className="round small" onClick={() => send("KEY_HOME")} aria-label="Home">
        <Icon name="home" size={18} />
      </button>
    </div>
  );
}
