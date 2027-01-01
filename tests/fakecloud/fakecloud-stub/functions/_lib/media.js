// The photo routes of src/index.js (handlePhotoApi), for the one signed-in user of the stand-in. fakecloud.sh copies
// the real src/photos.js and src/wall.js next to this file.
import { PhotoRequestError } from "./photos.js";

export const media = handler => async ({ request, env }) => {
  try { return await handler(request, env, "qa".padEnd(64, "0")); }
  catch (error) {
    const known = error instanceof PhotoRequestError;
    return Response.json({ error: error.message, code: known ? error.code : "PHOTO_FAILED" }, { status: known ? error.status : 502 });
  }
};
