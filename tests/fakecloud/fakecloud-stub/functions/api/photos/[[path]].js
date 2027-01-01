import { media } from "../../_lib/media.js";
import { handlePhotoRequest } from "../../_lib/photos.js";

export const onRequest = media(handlePhotoRequest);
