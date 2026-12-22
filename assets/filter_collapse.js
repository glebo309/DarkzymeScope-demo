document.addEventListener("click", function (e) {
    var row = e.target.closest(".bench-reset-row");
    if (!row) return;
    if (e.target.closest("#bench-reset-all")) return;
    var details = row.closest("details.bench-filter-panel");
    if (details) details.removeAttribute("open");
});
