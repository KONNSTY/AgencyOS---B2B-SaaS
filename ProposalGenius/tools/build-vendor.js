'use strict';
const esbuild = require('esbuild');
const path = require('node:path');

async function main() {
    await esbuild.build({
        stdin: {
            contents: "import html2pdf from 'html2pdf.js/src/index.js'; window.html2pdf = html2pdf;",
            resolveDir: path.join(__dirname, '..'),
            sourcefile: 'pdf-entry.js'
        },
        bundle: true, minify: true, platform: 'browser', format: 'iife',
        legalComments: 'linked',
        outfile: path.join(__dirname, '..', 'public', 'vendor', 'html2pdf.js')
    });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
