import panel from './panel.html?raw';
import { messages } from './messages.ts';
import {
  swingSpeeds,
  bindKey,
  defaults,
  readPreferences,
  serializePreferences,
  storageKey,
  systemLanguage,
  type Language,
  type Player,
  type Volume,
} from './preferences.ts';
import './style.css';

document.body.insertAdjacentHTML('beforeend', panel);
const preview = document.getElementById('preview');
type Category = 'swing' | 'audio' | 'controls' | 'display' | 'language';
const categories: readonly Category[] = ['swing', 'audio', 'controls', 'display', 'language'];
const markers = { swing: '↔', audio: '♫', controls: '⌘', display: '⛶', language: '文' };
const defaultLanguage = systemLanguage(navigator.languages);
export const dialog = document.querySelector<HTMLDialogElement>('#settings')!;
const confirmation = document.querySelector<HTMLDialogElement>('#confirm')!;
const open = document.querySelector<HTMLButtonElement>('#open')!;
const tabs = document.querySelector<HTMLElement>('#categories')!;
const content = document.querySelector<HTMLElement>('#content')!;

export let settings = defaults(defaultLanguage);
let category: Category = preview ? 'audio' : 'swing';
let pendingKey: Player | undefined;
let bindingError: 'duplicateKey' | 'unsupportedKey' | undefined;
let fullscreenError = false;
let storageFailed = false;

try {
  settings = readPreferences(localStorage.getItem(storageKey), defaultLanguage);
} catch {
  storageFailed = true;
}

function label(id: string, value: string) {
  document.getElementById(id)!.textContent = value;
}

function updateStorageNote() {
  label('storage-note', storageFailed ? messages[settings.language].storageFailed : '');
}

function save() {
  try {
    localStorage.setItem(storageKey, serializePreferences(settings));
    storageFailed = false;
  } catch {
    storageFailed = true;
  }
  updateStorageNote();
}

export function keyLabel(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  return code;
}

function renderPanel() {
  const strings = messages[settings.language];
  const heading = `<h3>${strings[category]}</h3>`;
  if (category === 'swing') {
    const choices = swingSpeeds.map(
      (speed) => `
      <label class="language-option">
        <input type="radio" name="swingSpeed" value="${speed}" ${speed === settings.swingSpeed ? 'checked' : ''}>
        <span>${speed.toFixed(1)}×</span>
      </label>`,
    );
    content.innerHTML =
      heading +
      `<fieldset class="swing-options">
      <legend>${strings.speed}</legend>${choices.join('')}
      </fieldset><p class="hint">${strings.speedNote}</p>`;
  } else if (category === 'audio') {
    const volumes = (['master', 'music', 'effects'] as const).map((key) => {
      const value = settings.audio[key];
      return `<div class="setting-row">
        <label for="volume-${key}">${strings[key]}</label>
        <div class="volume-control">
          <input id="volume-${key}" data-volume="${key}" type="range" min="0" max="100" value="${value}" style="--value: ${value}%">
          <output for="volume-${key}">${value}%</output>
        </div>
      </div>`;
    });
    const toggles = (['jointCue', 'muteInBackground'] as const).map(
      (key) =>
        `<label class="setting-row switch-row"><span>${strings[key]}</span>
        <input type="checkbox" data-toggle="${key}" ${settings.audio[key] ? 'checked' : ''}>
      </label>`,
    );
    content.innerHTML =
      heading + volumes.join('') + toggles.join('') + `<p class="hint">${strings.audioPreview}</p>`;
  } else if (category === 'controls') {
    const players = (['left', 'right'] as const).map(
      (player) => `<div class="setting-row">
      <span>${strings[player]}</span>
      <div class="binding">
        <kbd class="${player}">${keyLabel(settings.keys[player])}</kbd>
        <button type="button" class="secondary" id="bind-${player}" data-bind="${player}"
          aria-label="${strings.bind} · ${strings[player]}">${strings.bind}</button>
      </div>
    </div>`,
    );
    content.innerHTML =
      heading +
      players.join('') +
      `<div class="setting-row"><span>${strings.start}</span><kbd>Enter</kbd></div>
      <p id="binding-status" class="hint" role="status"></p>`;
    updateBindingStatus();
  } else if (category === 'display') {
    const fullscreenAvailable = document.fullscreenEnabled;
    const action = document.fullscreenElement ? strings.exitFullscreen : strings.enterFullscreen;
    content.innerHTML =
      heading +
      `<div class="setting-row"><span>${strings.fullscreen}</span>
      <button id="fullscreen" type="button" class="secondary" ${fullscreenAvailable ? '' : 'disabled'}>${action}</button></div>
      <p class="notice" role="status">${fullscreenError ? strings.fullscreenFailed : fullscreenAvailable ? '' : strings.fullscreenUnavailable}</p>`;
  } else {
    const options = [
      ['zh-CN', '简体中文'],
      ['ja', '日本語'],
      ['en', 'English'],
    ];
    content.innerHTML =
      heading +
      `<fieldset class="language-options"><legend class="sr-only">${strings.selectLanguage}</legend>
      ${options
        .map(
          ([code, name]) => `<label class="language-option">
        <input type="radio" name="language" lang="${code}" value="${code}" ${settings.language === code ? 'checked' : ''}>
        <span lang="${code}">${name}</span></label>`,
        )
        .join('')}
      </fieldset>`;
  }
}

function updateBindingStatus() {
  const strings = messages[settings.language];
  for (const button of content.querySelectorAll('button[data-bind]')) {
    button.setAttribute('aria-pressed', String(button.getAttribute('data-bind') === pendingKey));
  }
  document.getElementById('binding-status')!.classList.toggle('notice', !!pendingKey);
  label(
    'binding-status',
    pendingKey
      ? `${bindingError ? strings[bindingError] : strings.waiting + ' · ' + strings[pendingKey]} ${strings.cancelKey}`
      : strings.bindingHint,
  );
  if (pendingKey) document.getElementById('binding-status')!.scrollIntoView({ block: 'nearest' });
}

function render() {
  const strings = messages[settings.language];
  document.documentElement.lang = settings.language;
  if (preview) {
    label('preview-title', strings.preview);
    label('preview-hint', strings.panelClosed);
    label('open', strings.open);
  } else {
    open.setAttribute('aria-label', strings.title);
    open.title = strings.title;
  }
  label('settings-title', strings.title);
  label('done', strings.done);
  label('reset', strings.reset);
  label('reset-title', strings.reset);
  label('reset-prompt', strings.resetPrompt);
  label('cancel-reset', strings.cancel);
  label('confirm-reset', strings.confirmReset);
  document.getElementById('close')!.setAttribute('aria-label', strings.done);
  tabs.innerHTML = categories
    .map(
      (name) => `<button type="button" id="category-${name}" data-category="${name}"
    aria-pressed="${category === name}"><span aria-hidden="true">${markers[name]}</span>${strings[name]}</button>`,
    )
    .join('');
  renderPanel();
  updateStorageNote();
}

tabs.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-category]');
  if (!button) return;
  category = button.dataset.category as Category;
  content.scrollTop = 0;
  pendingKey = undefined;
  bindingError = undefined;
  fullscreenError = false;
  render();
  document.getElementById(button.id)?.focus();
});

content.addEventListener('input', (event) => {
  const input = event.target as HTMLInputElement;
  const key = input.dataset.volume as Volume | undefined;
  if (!key) return;
  settings = { ...settings, audio: { ...settings.audio, [key]: input.valueAsNumber } };
  input.style.setProperty('--value', `${input.value}%`);
  input.nextElementSibling!.textContent = `${input.value}%`;
  save();
});

content.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const toggle = input.dataset.toggle;
  if (input.name === 'swingSpeed' && input.checked) {
    const swingSpeed = swingSpeeds.find((speed) => speed === Number(input.value));
    if (swingSpeed) {
      settings = { ...settings, swingSpeed };
      save();
    }
  } else if (toggle === 'jointCue' || toggle === 'muteInBackground') {
    settings = { ...settings, audio: { ...settings.audio, [toggle]: input.checked } };
    save();
  } else if (input.name === 'language' && input.checked) {
    settings = { ...settings, language: input.value as Language };
    save();
    render();
    content.querySelector<HTMLInputElement>('input:checked')?.focus();
  }
});

content.addEventListener('click', async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!button) return;
  if (button.dataset.bind === 'left' || button.dataset.bind === 'right') {
    pendingKey = button.dataset.bind;
    bindingError = undefined;
    updateBindingStatus();
    return;
  }

  if (button.id === 'fullscreen') {
    fullscreenError = false;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      fullscreenError = true;
    }
    if (category === 'display') {
      renderPanel();
      document.getElementById('fullscreen')?.focus();
    }
  }
});

dialog.addEventListener('keydown', (event) => {
  if (!pendingKey) return;
  if (event.key === 'Tab') {
    pendingKey = undefined;
    bindingError = undefined;
    updateBindingStatus();
    return;
  }
  event.preventDefault();
  if (event.repeat) return;
  if (event.code === 'Escape') {
    pendingKey = undefined;
    bindingError = undefined;
    updateBindingStatus();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const player = pendingKey;
  const result = bindKey(settings, player, event.code);
  if ('error' in result) {
    bindingError = result.error;
    updateBindingStatus();
    return;
  }
  settings = result.settings;
  pendingKey = undefined;
  bindingError = undefined;
  save();
  renderPanel();
  document.getElementById(`bind-${player}`)?.focus();
});

document.addEventListener('fullscreenchange', () => {
  if (category === 'display') renderPanel();
});

export function openSettings() {
  dialog.showModal();
}
open.addEventListener('click', openSettings);
document.getElementById('done')!.addEventListener('click', () => dialog.close());
document.getElementById('close')!.addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  pendingKey = undefined;
  bindingError = undefined;
  renderPanel();
  if (preview) open.focus();
});
document.getElementById('reset')!.addEventListener('click', () => {
  pendingKey = undefined;
  bindingError = undefined;
  if (category === 'controls') updateBindingStatus();
  confirmation.returnValue = '';
  confirmation.showModal();
});
confirmation.addEventListener('close', () => {
  if (confirmation.returnValue !== 'reset') return;
  settings = defaults(defaultLanguage);
  save();
  render();
});

render();
if (preview) openSettings();
