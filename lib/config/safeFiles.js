"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { LOG_LANGUAGE, text } = require("../texts.js");

/** @typedef {[key: string, values?: object]} Problem - a text for the admin area and the log */

const explain = ([key, values], language) => text(`server.files.${key}`, values, language);

/** Something was not saved. The message is for the log, explain() for the person using the admin area */
class NotSavedError extends Error
{
	code = "NOT_SAVED";

	/** @param {Problem} problem */
	constructor(problem)
	{
		super(explain(problem, LOG_LANGUAGE));
		this.explain = () => explain(problem);
	}
}

/** files that exist but can't be used. They are never overwritten */
const damaged = new Set();

/** why the copy of the existing files failed, null when there is one or none is needed
 * @type {Problem|null} */
let backupProblem = null;

/** why nothing can be saved in the folder at all
 * @type {Problem|null} */
let folderProblem = null;

/** until December 2026 it had a German name */
const FOLDER = /^(?:backup|sicherung)-\d{4}-\d{2}-\d{2}/;

/**
 * On Windows, virus scanners and editors keep a new file open for a moment
 * @param {string} from
 * @param {string} to
 */
function rename(from, to)
{
	for(let attempt = 1; ; attempt++)
	{
		try
		{
			fs.renameSync(from, to);
			return;
		}
		catch(err)
		{
			if(attempt == 6 || !["EPERM", "EACCES", "EBUSY"].includes(err.code))
			{
				throw err;
			}
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
		}
	}
}

/** Write a file and wait until it really is on the disk */
function writeToDisk(file, data, mode = 0o666)
{
	const handle = fs.openSync(file, "w", mode);
	try
	{
		fs.writeFileSync(handle, data);
		fs.fsyncSync(handle);
	}
	finally
	{
		fs.closeSync(handle);
	}
}

/** The new name of a file has to be on the disk, too. Windows does that by itself and can't open folders */
function syncFolder(folder)
{
	if(process.platform == "win32")
	{
		return;
	}
	const handle = fs.openSync(folder, "r");
	try
	{
		fs.fsyncSync(handle);
	}
	catch(err)
	{
		//some network drives can't do this
	}
	finally
	{
		fs.closeSync(handle);
	}
}

/**
 * Read a file with settings.
 * @param {string} file
 * @param {(content: any) => boolean} isUsable
 * @returns {any} undefined when it is missing or damaged, see getProblems()
 */
function readSettings(file, isUsable)
{
	damaged.delete(file);
	if(!fs.existsSync(file))
	{
		return undefined;
	}
	try
	{
		const content = JSON.parse(fs.readFileSync(file, "utf-8"));
		if(isUsable(content))
		{
			return content;
		}
	}
	catch(err)
	{
		//the same as unusable content
	}
	damaged.add(file);
	return undefined;
}

/**
 * Create the folder when it is missing and try to write there. Docker creates a missing folder as
 * root, then we may only read it. Without this check nobody would notice before the first change.
 * @param {string} folder
 */
function checkFolder(folder)
{
	folderProblem = null;
	const probe = path.join(folder, `schreibtest-${process.pid}.tmp`);
	try
	{
		fs.mkdirSync(folder, { recursive: true });
		fs.writeFileSync(probe, "");
		fs.rmSync(probe);
	}
	catch(err)
	{
		const isDenied = ["EACCES", "EPERM", "EROFS"].includes(err.code);
		folderProblem = [!isDenied ? "folder" : process.platform == "win32" ? "folderWindows" : "folderDocker", { folder: path.basename(folder), reason: err.code ?? err.message }];
	}
}

/** @returns {Problem} */
const describeDamage = (file) => ["damaged", { file: path.normalize(file).replaceAll("\\", "/") }];

/**
 * What keeps settings from being saved, for the admin area and the log
 * @param {string} [language]
 */
function getProblems(language)
{
	return [folderProblem, ...[...damaged].map(describeDamage), backupProblem].filter(Boolean).map((problem) => explain(problem, language));
}

/**
 * Copy the existing files into a folder with the date, once, before this version changes anything.
 * @param {string} folder
 * @returns {string|null} the name of a new copy
 */
function backUpOnce(folder)
{
	backupProblem = null;
	if(folderProblem)
	{
		return null; //it is tried again before anything is saved
	}
	const entries = fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }) : [];
	const files = entries.filter((entry) => !entry.isDirectory() && !entry.name.endsWith(".tmp")).map((entry) => entry.name);
	if(files.length == 0 || entries.some((entry) => entry.isDirectory() && FOLDER.test(entry.name)))
	{
		return null;
	}
	if(damaged.size > 0)
	{
		backupProblem = ["noBackupDamaged"];
		return null;
	}

	const now = new Date();
	const name = `backup-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	const unfinished = path.join(folder, `unfertig-${name}`);
	try
	{
		fs.rmSync(unfinished, { recursive: true, force: true });
		fs.mkdirSync(unfinished);
		for(const file of files)
		{
			const content = fs.readFileSync(path.join(folder, file));
			writeToDisk(path.join(unfinished, file), content);
			if(!fs.readFileSync(path.join(unfinished, file)).equals(content))
			{
				throw new Error(`the copy of ${file} is different`);
			}
		}
		syncFolder(unfinished);
		rename(unfinished, path.join(folder, name));
		syncFolder(folder);
		return name;
	}
	catch(err)
	{
		backupProblem = ["noBackup", { reason: err.code ?? err.message }];
		return null;
	}
}

/** @throws {NotSavedError} when this file must not be written */
function assertWritable(file)
{
	if(damaged.has(file))
	{
		throw new NotSavedError(describeDamage(file));
	}
	if(folderProblem)
	{
		checkFolder(path.dirname(file)); //it may work by now
	}
	if(folderProblem)
	{
		throw new NotSavedError(folderProblem);
	}
	backUpOnce(path.dirname(file));
	if(backupProblem)
	{
		throw new NotSavedError(backupProblem);
	}
}

/**
 * Save settings. When the power fails meanwhile, the file has either the old or the new content.
 * @param {string} file
 * @param {any} content
 * @throws {NotSavedError} the old file is unchanged then
 */
function writeSettings(file, content)
{
	assertWritable(file);
	//a link stays a link
	const exists = fs.existsSync(file);
	const target = exists ? fs.realpathSync(file) : file;
	const unfinished = target + ".tmp";
	try
	{
		writeToDisk(unfinished, JSON.stringify(content, null, 2), exists ? fs.statSync(file).mode : undefined);
		rename(unfinished, target);
		syncFolder(path.dirname(target));
	}
	catch(err)
	{
		try
		{
			fs.rmSync(unfinished, { force: true });
		}
		catch(rmError)
		{
			//it is in the way, but the first error says more
		}
		throw new NotSavedError(["notSaved", { file: path.basename(file), reason: err.code ?? err.message }]);
	}
}

module.exports = { readSettings, writeSettings, assertWritable, backUpOnce, checkFolder, getProblems };
