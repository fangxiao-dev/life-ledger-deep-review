import { media } from "../../_lib/media.js";
import { handleWallRequest } from "../../_lib/wall.js";

export const onRequest = media(handleWallRequest);
