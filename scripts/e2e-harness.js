// Development-only integration harness. Not copied into production builds.
// It keeps the real main process/security policy, while making native file
// dialogs deterministic and allowing a local CDP connection for assertions.
const { app, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const originalHasSwitch = app.commandLine.hasSwitch.bind(app.commandLine);
app.commandLine.hasSwitch = function (name) {
  // Only the test harness may relocate its profile / open a CDP port. The
  // production build blocks both switches in main.js.
  if (name === 'remote-debugging-port' || name === 'user-data-dir') return false;
  return originalHasSwitch(name);
};

const outputDir = process.env.ASTARIX_E2E_OUTPUT || path.join(app.getPath('temp'), 'astarix-e2e-output');
fs.mkdirSync(outputDir, { recursive: true });
let saveCounter = 0;
dialog.showSaveDialog = async (_window, options = {}) => {
  saveCounter++;
  const title = String(options.title || 'save');
  let name = 'download-' + saveCounter + '.bin';
  if (/screenshot/i.test(title)) name = 'screenshot-' + saveCounter + '.png';
  else if (/bookmark/i.test(title)) name = 'bookmarks-' + saveCounter + '.html';
  return { canceled: false, filePath: path.join(outputDir, name) };
};
dialog.showOpenDialog = async () => {
  const file = process.env.ASTARIX_E2E_BOOKMARK_FILE;
  return file && fs.existsSync(file) ? { canceled: false, filePaths: [file] } : { canceled: true, filePaths: [] };
};
const consentDecisionFile = path.join(outputDir, 'consent-decision.json');
const consentDialogLog = path.join(outputDir, 'consent-dialogs.log');
dialog.showMessageBox = async (_window, options = {}) => {
  // Count native prompts so the integration suite can prove that a failed
  // HTTPS upgrade produces exactly one dialog (main-process authority).
  try { fs.appendFileSync(path.join(outputDir, 'messagebox.log'), options && options.astarixConsent ? 'C' : 'x'); } catch (_) {}
  if (!options || options.astarixConsent !== true) return { response: 1, checkboxChecked: false };
  // Only the harness decides the answer; production never reads this file.
  // Default is denial, so a missing or malformed control never grants access.
  try {
    fs.appendFileSync(consentDialogLog, JSON.stringify({
      title: String(options.title || ''),
      message: String(options.message || ''),
      detail: String(options.detail || ''),
    }) + '\n');
  } catch (_) {}
  let approved = false;
  try {
    approved = JSON.parse(fs.readFileSync(consentDecisionFile, 'utf8')) === 'approve';
  } catch (_) {}
  return { response: approved ? 0 : 1, checkboxChecked: false };
};

require('../main');
