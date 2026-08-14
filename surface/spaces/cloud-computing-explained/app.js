// Tab panels
document.querySelectorAll("[data-tabs]").forEach((group) => {
  const tabs = group.querySelectorAll(".tab");
  const panels = group.querySelectorAll(".tab-panel");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.toggle("active", t === tab));
      panels.forEach((p) => p.classList.toggle("active", p.dataset.panel === tab.dataset.tab));
    });
  });
});

// Highlight active nav link
document.querySelectorAll(".nav a").forEach((a) => {
  if (a.getAttribute("href") === location.pathname.split("/").pop()) a.classList.add("active");
});
