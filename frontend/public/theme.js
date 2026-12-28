// Runs before the first paint so the saved look never flashes. Kept in a file because the CSP blocks inline scripts.
(function () {
  var root = document.documentElement, get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var theme = get("vf-theme"), motion = get("vf-motion");
  root.classList.toggle("light", theme === "light" || (theme === "system" && matchMedia("(prefers-color-scheme: light)").matches));
  root.classList.toggle("reduce-motion", motion === "reduced" || (motion !== "full" && matchMedia("(prefers-reduced-motion: reduce)").matches));
})();
