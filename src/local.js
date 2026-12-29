import { startReader } from "./app.js";
import { setBasemap } from "./map.js";
import suzhou from "./maps/suzhou.json" with { type: "json" };

setBasemap(suzhou);
startReader();
