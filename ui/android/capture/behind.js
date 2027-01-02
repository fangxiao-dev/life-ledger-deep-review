// The page behind the panel opened with "+" (SPEC e, row 1). Its parts are scaled about one point, the middle of the
// screen, so they move as one page. Not their container: a transform there would take the fixed bottom bar with it
// and could change how far the page scrolls.
import { MOTION, animate, easeOf } from "../../kit/motion.js";
import { motionTravelDisabled } from "../../motion.js";

const PARTS = ".ll-android > .ll-android-bar, .ll-android > .main-content, .ll-android > .ll-android-nav";

// Returns the way back, which leaves no style behind; undefined with reduced motion, where nothing moves.
export function pushBack() {
  if (motionTravelDisabled()) return undefined;
  const middle = window.innerHeight / 2;
  const parts = [...document.querySelectorAll(PARTS)].map(node => ({ node, origin: `50% ${middle - node.getBoundingClientRect().top}px` }));
  const running = parts.flatMap(({ node, origin }) => {
    node.style.transformOrigin = origin;
    return animate(node, "capture", "behind");
  });
  return () => {
    running.forEach(animation => animation.cancel());
    const { duration, easing } = MOTION.sheet.exit[0];
    const [shrunk] = MOTION.capture.behind[0].frames;
    for (const { node, origin } of parts) {
      node.style.transform = node.style.borderRadius = node.style.transformOrigin = "";
      // Back along with the leaving sheet; the frames carry the origin, so nothing stays on the element.
      node.animate([{ ...shrunk, transformOrigin: origin }, { transform: "none", borderRadius: "0px", transformOrigin: origin }],
        { duration, easing: `cubic-bezier(${easeOf(easing).join(",")})` });
    }
  };
}
