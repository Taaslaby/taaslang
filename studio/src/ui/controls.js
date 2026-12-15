import { UI_TEXT } from '../lang/messages.js';
import { download } from './download.js';
import { mountTopbar } from './topbar.js';

// The toolbar only dispatches user intent. It does not own a running
// program, a workspace, or the choice of runtime.
export function mountControls() {
  let uiLang = 'sah';
  const t = (key) => UI_TEXT[uiLang][key] || key;
  const statusDot = document.getElementById('status-dot');
  const btnRun = document.getElementById('btn-run');
  const btnStop = document.getElementById('btn-stop');
  const btnCopy = document.getElementById('btn-copy');
  const btnDownload = document.getElementById('btn-download');
  const btnLang = document.getElementById('btn-lang');
  const btnCase = document.getElementById('btn-case');
  const sakhaToast = document.getElementById('sakha-bar-toast');
  let upperCase = false;
  let toastTimer = null;

  // ── Панель быстрого ввода букв саха (ҕ ҥ ө һ ү) прямо в активное поле Blockly ──
  function showToast(msg) {
    sakhaToast.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { sakhaToast.textContent = ''; }, 1400);
  }

  function updateSakhaKeyLabels() {
    document.querySelectorAll('.sakha-key[data-char]').forEach((btn) => {
      const ch = btn.dataset.char;
      btn.textContent = upperCase ? ch.toUpperCase() : ch;
    });
    btnCase.classList.toggle('is-upper', upperCase);
    btnCase.setAttribute('aria-pressed', String(upperCase));
  }

  function press(button, action) {
    // Keep focus in Blockly when typing with a pointer. Native keyboard
    // and assistive-technology activation arrive without a pointerdown.
    button.addEventListener('pointerdown', event => { event.preventDefault(); action(); });
    button.addEventListener('click', event => { if (!event.detail) action(); });
  }

  press(btnCase, () => {
    upperCase = !upperCase;
    updateSakhaKeyLabels();
  });

  document.querySelectorAll('.sakha-key[data-char]').forEach((btn) => {
    press(btn, () => {
      const ch = upperCase ? btn.dataset.char.toUpperCase() : btn.dataset.char;
      const active = document.activeElement;
      if (active?.matches('input:not([type]), input[type="text"], textarea')) {
        const start = active.selectionStart ?? active.value.length;
        const end = active.selectionEnd ?? active.value.length;
        active.value = active.value.slice(0, start) + ch + active.value.slice(end);
        active.setSelectionRange(start + ch.length, start + ch.length);
        active.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(ch).catch(() => {});
        showToast(t('lettersCopied') + ch);
      }
    });
  });

  function status(mode, canStop = false) {
    btnStop.disabled = !canStop;
    statusDot.classList.toggle('is-running', mode === 'running');
    statusDot.classList.toggle('is-error', mode === 'error');
  }

  function preset(name) {
    document.querySelectorAll('.preset-btn').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.preset === name);
      b.setAttribute('aria-pressed', String(b.dataset.preset === name));
    });
  }

  function bind({ run, stop, read, open, edits, files, onLanguage }) {
    function translate() {
      document.documentElement.lang = uiLang;
      document.title = t('pageTitle');
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.dataset.i18n;
        if (UI_TEXT[uiLang][key]) el.textContent = UI_TEXT[uiLang][key];
      });
      document.querySelectorAll('[data-i18n-title]').forEach((el) => {
        const key = el.dataset.i18nTitle;
        if (UI_TEXT[uiLang][key]) el.title = UI_TEXT[uiLang][key];
      });
      document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
        const key = el.dataset.i18nAria;
        if (UI_TEXT[uiLang][key]) el.setAttribute('aria-label', UI_TEXT[uiLang][key]);
      });
      btnLang.title = t('langTitle');
      onLanguage();
    }

    btnLang.addEventListener('click', () => {
      uiLang = uiLang === 'sah' ? 'ru' : 'sah';
      translate();
    });
    btnRun.addEventListener('click', run);
    btnStop.addEventListener('click', stop);
    const menus = mountTopbar({ t, open, edits, files });
    edits.onChange(menus.refresh);

    btnCopy.addEventListener('click', async () => {
      const currentProgram = read();
      if (!currentProgram.code) return;
      try {
        await navigator.clipboard.writeText(currentProgram.code);
        btnCopy.textContent = t('copied');
        setTimeout(() => { btnCopy.textContent = t('copy'); }, 1200);
      } catch {
        // ignore
      }
    });

    btnDownload.addEventListener('click', () => {
      const { code } = read();
      if (code) download(code, files.name() + '.taas', 'text/plain');
    });

    translate();
  }

  return { t, toast: showToast, bind, status, preset };
}
