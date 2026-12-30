/** The staging site (`dev.…`), where the backup watch emails nobody; production's is real. */
export const isStaging = (host: string = window.location.hostname) => host.startsWith('dev.');
