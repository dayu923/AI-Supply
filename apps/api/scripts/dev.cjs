const { spawn } = require('node:child_process')
const ts = require('typescript')

let api
let restart = false
let stopping = false
const host = ts.createWatchCompilerHost('tsconfig.json', { noEmitOnError: true }, ts.sys, ts.createSemanticDiagnosticsBuilderProgram)

function startApi() {
    restart = false
    api = spawn(process.execPath, ['--env-file-if-exists=.env', 'dist/main.js'], { stdio: 'inherit' })
    api.once('close', () => {
        api = undefined
        if (stopping) process.exit()
        if (restart) startApi()
    })
}

host.afterProgramCreate = (program) => {
    if (stopping) return
    const result = program.emit()
    if (result.emitSkipped) {
        console.error(
            ts.formatDiagnosticsWithColorAndContext(result.diagnostics, {
                getCanonicalFileName: (name) => name,
                getCurrentDirectory: ts.sys.getCurrentDirectory,
                getNewLine: () => ts.sys.newLine
            })
        )
        return
    }
    if (!api) {
        startApi()
        return
    }
    restart = true
    api.kill()
}

const watcher = ts.createWatchProgram(host)
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        stopping = true
        watcher.close()
        if (api) api.kill()
        else process.exit()
    })
}
