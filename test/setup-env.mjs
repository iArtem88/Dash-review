// The unit tests assert the Russian texts of the engine. Loaded with `node --import` before every test command,
// this makes Russian the engine language for the tests and the processes they start, whatever the locale is.
process.env.DASH_REVIEW_LANG ||= 'ru';

// The tests must not read or change the data of this checkout (library, remembered settings): every test process
// gets its own empty data directory unless the caller chose one.
import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
// On macOS the temporary directory is reached through a link (/var -> /private/var), and the engine refuses paths with
// links on purpose. The tests keep their files under the real path.
if (process.platform !== 'win32') process.env.TMPDIR = realpathSync(tmpdir());
if (!process.env.DASH_REVIEW_HOME) {
    const home = mkdtempSync(join(tmpdir(), 'dash-review-test-home-'));
    process.env.DASH_REVIEW_HOME = home;
    process.on('exit', () => rmSync(home, {recursive: true, force: true}));
}
