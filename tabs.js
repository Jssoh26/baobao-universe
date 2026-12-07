/* ---------------------------------------------------------------------------
   Inner tabs: one pattern for the Pet and Exercise pages.

   Markup: a [data-inner-tabs="name"] tablist whose [role="tab"] buttons
   carry data-tab and aria-controls (the panel's id). The chosen tab is kept
   per page on this device, so coming back opens where you left off.
--------------------------------------------------------------------------- */

const INNER_TAB_KEY = "baobao.tab.";

function innerTabList(name) {
  return document.querySelector(`[data-inner-tabs="${name}"]`);
}

function selectInnerTab(name, key, fromUser = false) {
  const list = innerTabList(name);
  if (!list) return;
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const chosen = tabs.find(tab => tab.dataset.tab === key) || tabs[0];
  tabs.forEach(tab => {
    const on = tab === chosen;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute("aria-controls"));
    if (panel) panel.hidden = !on;
  });
  try {
    localStorage.setItem(INNER_TAB_KEY + name, chosen.dataset.tab);
  } catch {}

  if (fromUser) {
    // If the page was scrolled down past the tabs, bring the new panel's
    // start back into view (just under the pinned tabs), not the page top.
    const section = list.closest(".section");
    const panel = document.getElementById(chosen.getAttribute("aria-controls"));
    if (section && panel) {
      const pinnedTop = parseFloat(getComputedStyle(list).top) || 0;
      const target = panel.offsetTop - list.offsetHeight - pinnedTop - 16;
      if (section.scrollTop > target) section.scrollTop = Math.max(0, target);
    }
  }
  document.dispatchEvent(new CustomEvent("innertab", { detail: { name, tab: chosen.dataset.tab } }));
}

function initInnerTabs() {
  document.querySelectorAll("[data-inner-tabs]").forEach(list => {
    const name = list.dataset.innerTabs;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectInnerTab(name, tab.dataset.tab, true));
      tab.addEventListener("keydown", event => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (event.key === "Home" || event.key === "End" || step) {
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + step + tabs.length) % tabs.length;
          tabs[next].focus();
          selectInnerTab(name, tabs[next].dataset.tab, true);
        }
      });
    });
    let saved = null;
    try {
      saved = localStorage.getItem(INNER_TAB_KEY + name);
    } catch {}
    selectInnerTab(name, saved || tabs[0]?.dataset.tab);
  });
}

initInnerTabs();
