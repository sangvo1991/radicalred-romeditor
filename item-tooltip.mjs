export function bindItemTooltip(panel, getItem) {
  const title = panel.querySelector('strong');
  const description = panel.querySelector('[data-item-description]');
  const locations = panel.querySelector('ul');
  const note = panel.querySelector('[data-item-note]');
  let anchor = null;
  let pinned = false;
  let dismissTimer;

  function dismiss() {
    clearTimeout(dismissTimer);
    if (!anchor) return;
    anchor.removeAttribute('aria-describedby');
    if (panel.hidePopover && panel.matches(':popover-open')) panel.hidePopover();
    panel.hidden = true;
    anchor = null;
    pinned = false;
  }

  function position() {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const scroller = anchor.closest('.catalog-list')?.getBoundingClientRect();
    if (rect.bottom <= (scroller?.top ?? 0) || rect.top >= (scroller?.bottom ?? innerHeight)) {
      dismiss();
      return;
    }
    const { width, height } = panel.getBoundingClientRect();
    const margin = 10;
    const gap = 7;
    const below = rect.bottom + gap;
    const above = rect.top - height - gap;
    const top = below + height <= innerHeight - margin || above < margin ? below : above;
    panel.style.left = Math.max(margin, Math.min(rect.left, innerWidth - width - margin)) + 'px';
    panel.style.top = Math.max(margin, Math.min(top, innerHeight - height - margin)) + 'px';
  }

  function show(trigger) {
    clearTimeout(dismissTimer);
    if (anchor === trigger) return;
    dismiss();

    const [, name, , summary, sources = [], restriction] = getItem(Number(trigger.dataset.itemDetails)) ?? [];
    title.textContent = name ?? trigger.querySelector('strong').textContent;
    description.textContent = summary || 'No description recorded.';
    locations.replaceChildren();
    for (const [place, method] of sources) {
      const entry = document.createElement('li');
      const label = document.createElement('span');
      label.className = 'item-source-type';
      label.textContent = method;
      const placeName = document.createElement('span');
      placeName.textContent = place;
      entry.append(label, placeName);
      locations.append(entry);
    }
    note.textContent = restriction ?? (sources.length ? '' : 'No location recorded in the 4.1 data.');
    note.hidden = !note.textContent;

    const host = trigger.closest('dialog') ?? document.body;
    if (panel.parentElement !== host) host.append(panel);
    anchor = trigger;
    panel.hidden = false;
    panel.showPopover?.();
    anchor.setAttribute('aria-describedby', panel.id);
    position();
  }

  function dismissAfterHover() {
    clearTimeout(dismissTimer);
    dismissTimer = setTimeout(() => {
      if (anchor && !pinned && !anchor.matches(':hover, :focus-visible') && !panel.matches(':hover')) dismiss();
    }, 160);
  }

  function findItem(target) {
    return target instanceof Element ? target.closest('[data-item-details]') : null;
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    const trigger = findItem(event.target);
    if (trigger) show(trigger);
    else if (panel.contains(event.target)) clearTimeout(dismissTimer);
  });
  document.addEventListener('pointerout', event => {
    if (!anchor || event.pointerType === 'touch') return;
    const withinDetails = element => anchor.contains(element) || panel.contains(element);
    if (withinDetails(event.target) && !withinDetails(event.relatedTarget)) dismissAfterHover();
  });
  document.addEventListener('focusin', event => {
    const trigger = findItem(event.target);
    if (trigger) show(trigger);
    else if (!panel.contains(event.target)) dismiss();
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.contains(event.target) && !anchor?.contains(event.target)) dismiss();
  });
  document.addEventListener('click', event => {
    const trigger = findItem(event.target);
    if (!trigger) return;
    if (anchor === trigger && pinned) {
      dismiss();
      return;
    }
    show(trigger);
    pinned = true;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && anchor) {
      event.preventDefault();
      dismiss();
    }
  }, true);
  document.addEventListener('scroll', event => {
    if (panel.contains(event.target)) return;
    if (pinned || anchor?.matches(':focus-visible')) position();
    else dismiss();
  }, true);
  window.addEventListener('resize', position);
  document.addEventListener('close', event => {
    if (event.target.contains(anchor)) dismiss();
  }, true);

  return container => {
    if (container.contains(anchor)) dismiss();
  };
}
