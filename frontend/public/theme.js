// Runs before the first paint so the saved theme never flashes. Kept in a file because the CSP blocks inline scripts.
document.documentElement.classList.toggle("light", localStorage.getItem("vf-theme") === "light");
