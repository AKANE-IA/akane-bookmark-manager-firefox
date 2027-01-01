import {runBookmarkTests} from './bookmarks.test.js';
import {runSearchTests} from './search.test.js';
import {runTransferTests} from './transfer.test.js';
import {runUndoTests} from './undo.test.js';
import {runFaviconTests} from './favicons.test.js';
import {runTagTests} from './tags.test.js';
import {runPopupTests} from './popup.test.js';
import {runManagerTests} from './manager.test.js';

const suites = [['bookmarks',runBookmarkTests],['search',runSearchTests],['transfer',runTransferTests],['undo',runUndoTests],['favicons',runFaviconTests],['tags',runTagTests],['popup',runPopupTests],['manager',runManagerTests]];
const result = {};
for (const [name,run] of suites) {
  try {
    const report = await run();
    if (Array.isArray(report)) {
      const failures = report.filter(item => !(item.passed ?? item.ok));
      result[name] = {total:report.length,passed:report.length-failures.length,failures};
    } else {
      result[name] = {total:report.total,passed:report.passed,failures:report.failures ?? [],timings:report.timings ?? []};
    }
  } catch (error) {
    result[name] = {error:String(error),summary:error.summary ?? null};
  }
}
const passed = Object.values(result).every(report => !report.error && report.passed === report.total);
document.querySelector('#result').dataset.passed = String(passed);
document.querySelector('#result').textContent = JSON.stringify(result,null,2);
