import {AKANE_ICONS} from './akane-icon-catalog.js';
import {akaneIconId, akaneIconValue, iconSource} from './favicons.js';

const COLLECTIONS = [['', 'All collections'], ['mono', 'Mono'], ['flat', 'Flat']];
const currentTheme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
const node = (tag, text = '', className = '') => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
};

export function setIconSource(picture, value) {
  const id = akaneIconId(value);
  if (id) picture.dataset.akaneIcon = id;
  else delete picture.dataset.akaneIcon;
  const source = iconSource(value, currentTheme());
  if (picture.getAttribute('src') !== source) picture.setAttribute('src', source);
}

export function refreshIconThemes(root = document) {
  for (const picture of root.querySelectorAll('img[data-akane-icon]')) setIconSource(picture, akaneIconValue(picture.dataset.akaneIcon));
}

export function createAkaneGallery(onSelect) {
  const element = node('div', '', 'akane-gallery');
  const toggle = node('button', 'Choose from AKANE Icons');
  toggle.type = 'button';
  toggle.id = 'akane-gallery-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'akane-gallery-panel');
  const panel = node('div', '', 'akane-gallery-panel');
  panel.id = 'akane-gallery-panel';
  panel.hidden = true;
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Search AKANE Icons';
  search.setAttribute('aria-label', 'Search AKANE Icons');
  const collection = node('select');
  collection.setAttribute('aria-label', 'Icon collection');
  for (const [value, text] of COLLECTIONS) {
    const option = node('option', text);
    option.value = value;
    collection.append(option);
  }
  const empty = node('p', 'No icons match your search.', 'helper');
  empty.setAttribute('role', 'status');
  empty.hidden = true;
  const grid = node('div', '', 'akane-gallery-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'AKANE Icons');
  panel.append(search, collection, empty, grid);
  element.append(toggle, panel);

  let selected = null;
  const choices = [];

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  function markSelected() {
    for (const {icon, button} of choices) button.setAttribute('aria-pressed', String(icon.id === selected));
  }
  function filter() {
    const query = search.value.trim().toLowerCase();
    let shown = 0;
    for (const {icon, button} of choices) {
      button.hidden = Boolean(collection.value && icon.collection !== collection.value) || !icon.label.toLowerCase().includes(query);
      if (!button.hidden) shown += 1;
    }
    empty.hidden = shown > 0;
  }
  function build() {
    if (choices.length) return;
    for (const icon of AKANE_ICONS) {
      const name = icon.label + ' (' + (icon.collection === 'mono' ? 'Mono' : 'Flat') + ')';
      const button = node('button', '', 'akane-choice');
      button.type = 'button';
      button.title = name;
      button.dataset.iconId = icon.id;
      button.setAttribute('aria-label', name);
      const picture = node('img');
      picture.alt = '';
      picture.loading = 'lazy';
      setIconSource(picture, akaneIconValue(icon.id));
      button.append(picture, node('span', icon.label));
      button.addEventListener('click', () => {
        setOpen(false);
        onSelect(akaneIconValue(icon.id), name);
        toggle.focus();
      });
      grid.append(button);
      choices.push({icon, button});
    }
  }

  toggle.addEventListener('click', () => {
    const open = panel.hidden;
    if (open) {
      build();
      markSelected();
      refreshIconThemes(grid);
    }
    setOpen(open);
    if (open) search.focus();
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      toggle.focus();
    } else if (event.key === 'Enter' && event.target === search) {
      event.preventDefault();
    }
  });
  search.addEventListener('input', filter);
  collection.addEventListener('change', filter);

  return {
    element,
    update({disabled, value}) {
      toggle.disabled = disabled;
      if (disabled) setOpen(false);
      selected = akaneIconId(value);
      markSelected();
    }
  };
}
