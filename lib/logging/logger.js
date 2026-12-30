class Logger {
    debugMode = false;

    setDebug(debug) {
        this.debugMode = debug;
    }

    formatPrefix(level) {
        return `[${level}]`.padEnd(7);
    }

    formatMessage(msg, level) {
        return `${this.formatPrefix(level)} ${msg}`;
    }

    info(msg) {
        console.log(this.formatMessage(msg, 'INFO'));
    }

    warn(msg) {
        console.warn(this.formatMessage(msg, 'WARN'));
    }

    error(msg) {
        console.error(this.formatMessage(msg, 'ERROR'));
    }

    debug(msg) {
        if (this.debugMode) {
            console.debug(this.formatMessage(msg, 'DEBUG'));
        }
    }
}

const logger = new Logger();
module.exports = logger;