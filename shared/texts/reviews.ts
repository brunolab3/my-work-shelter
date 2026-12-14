// The Review room: others' PRs that ask for the Overseer's review (shared/reviews.ts, server/reviewRoom.ts,
// web/src/ui/Review.tsx) (catalogue: shared/texts.ts)
import type { LocalizedText } from '../language.ts';

export const REVIEWS: Record<string, LocalizedText> = {
  // board
  'reviews.title': { es: 'PR que esperan tu revisión', en: 'PRs awaiting your review' },
  'reviews.column.review': { es: 'Por revisar', en: 'To review' },
  'reviews.column.changes': { es: 'Cambios pedidos', en: 'Changes requested' },
  'reviews.column.approved': { es: 'Aprobados', en: 'Approved' },
  'reviews.reading': { es: 'Leyendo GitHub…', en: 'Reading GitHub…' },
  'reviews.noGithub': { es: 'Conecta GitHub en la Cámara acorazada para ver los PR que esperan tu revisión.', en: 'Connect GitHub in the Vault to see the PRs awaiting your review.' },
  'reviews.empty': { es: 'Nada aquí', en: 'Nothing here' },
  'reviews.open': { es: 'Revisar', en: 'Review' },
  'reviews.openHint': { es: 'Abre su revisión: una copia del PR y una conversación en ella (Enter)', en: 'Opens its review: a copy of the PR and a conversation in it (Enter)' },
  'reviews.continue': { es: 'Seguir revisando', en: 'Continue review' },
  'reviews.done': { es: 'Terminar revisión', en: 'Done with this review' },
  'reviews.doneHint': { es: 'Quita su copia y su holograma; el PR sigue en el tablero', en: 'Removes its copy and its hologram; the PR stays on the board' },
  'reviews.cardReview': { es: 'Revisar', en: 'Review' },
  'reviews.cardReviewHint': { es: 'Empieza su revisión con IA, en la copia y la conversación de su revisión', en: 'Starts its AI review, in its review\'s copy and conversation' },
  'reviews.cardConversation': { es: 'Conversación', en: 'Conversation' },
  'reviews.cardConversationHint': { es: 'Abre la conversación de su revisión, donde está su holograma', en: 'Opens its review\'s conversation, where its hologram stands' },
  'reviews.openPR': { es: 'Abrir PR', en: 'Open PR' },
  'reviews.compare': { es: 'Comparar', en: 'Compare' },
  'reviews.compareHint': { es: 'La página de comparación del PR desde la copia de su revisión (que empieza si no estaba), la misma que usa su revisión con IA', en: 'The PR\'s compare page from its review\'s copy (started if it wasn\'t), the same one its AI review uses' },
  'reviews.intercomPRHint': { es: 'El PR de esta revisión, en GitHub', en: 'This review\'s PR, on GitHub' },
  'reviews.draft': { es: 'borrador', en: 'draft' },
  'reviews.byAuthor': { es: 'de {author}', en: 'by {author}' },
  'reviews.noRoom': { es: 'Sin sala en el refugio: se revisa solo con el diff', en: 'No room in the shelter: reviewed from the diff only' },
  'reviews.hologram': { es: 'Con holograma en la sala', en: 'With a hologram in the room' },
  'reviews.goToRoom': { es: 'Sala de Revisión', en: 'Review room' },
  'reviews.goToRoomHint': { es: 'Los PR de otros que esperan tu revisión', en: 'Other people\'s PRs awaiting your review' },
  'reviews.boardAction': { es: 'PR por revisar ({n})', en: 'PRs to review ({n})' },
  'reviews.screen': { es: 'REVISIÓN', en: 'REVIEW' },
  // server
  'reviews.notFound': { es: 'No encuentro la revisión {key}: puede que ya no espere la tuya.', en: 'Can\'t find the review {key}: it may no longer await yours.' },
  'reviews.couldNotCheckOut': { es: 'No pude sacar una copia del PR #{number} de {repo}: {error}', en: 'Couldn\'t check out PR #{number} of {repo}: {error}' },
  'reviews.closeConversationFirst': { es: 'La revisión {key} tiene una conversación abierta: ciérrala y vuelve a terminarla.', en: 'The review {key} has an open conversation: close it and finish it again.' },
  'reviews.workLeft': { es: '{key} ya no espera tu revisión, pero hay cambios en su copia ({where}). ¿La quito igualmente?', en: '{key} no longer awaits your review, but its copy has changes ({where}). Remove it anyway?' },
  'reviews.removeAnyway': { es: 'Quitarla', en: 'Remove it' },
  'reviews.keep': { es: 'Dejarla', en: 'Keep it' },
  'reviews.retired': { es: 'Revisión {key} terminada: su copia y su holograma se han ido.', en: 'Review {key} done: its copy and its hologram are gone.' },
  // to the review's conversation
  'reviews.prompt': {
    es: `Revisión de {key}: el Supervisor te pide revisar este PR de otra persona. Su copia es un repositorio aparte, separado en su commit de cabeza (sin rama local):
{pr}

{jira}

Antes de revisar, lee el CLAUDE.md y el AGENTS.md del repo (y lo que enlacen): son sus normas. Lee el diff contra su base (\`git diff origin/<base>...HEAD\` en su copia, o \`gh pr diff\`), la descripción y las conversaciones del PR (\`gh pr view --comments\`), y comprueba que cumple la tarea.
Prepara la revisión: un resumen, los comentarios en línea (archivo:línea, con el porqué y una propuesta) y el veredicto (aprobar, pedir cambios o comentar). Enséñasela al Supervisor y pregúntale con AskUserQuestion antes de publicar nada: no publiques sin su sí.`,
    en: `Review of {key}: the Overseer asks you to review this PR by someone else. Its copy is a separate repository, detached at its head commit (no local branch):
{pr}

{jira}

Before reviewing, read the repo's CLAUDE.md and AGENTS.md (and what they link): they are its rules. Read the diff against its base (\`git diff origin/<base>...HEAD\` in its copy, or \`gh pr diff\`), the PR's description and conversations (\`gh pr view --comments\`), and check that it does the task.
Draft the review: a summary, the inline comments (file:line, with the why and a suggestion) and the verdict (approve, request changes or comment). Show it to the Overseer and ask with AskUserQuestion before posting anything: don't post without their yes.`,
  },
  'reviews.promptPR': { es: '- {repo}#{number} «{title}», de {author} ({url}): {base} ← {branch}. Copia: {where}', en: '- {repo}#{number} “{title}”, by {author} ({url}): {base} ← {branch}. Copy: {where}' },
  'reviews.promptHere': { es: 'esta carpeta', en: 'this folder' },
  'reviews.promptNoWorktree': { es: 'ninguna (su repo no tiene sala en el refugio: revisa con `gh pr diff`)', en: 'none (its repo has no room in the shelter: review with `gh pr diff`)' },
  'reviews.promptJira': { es: 'La tarea en Jira, {key} «{title}» (estado: {state}; épica: {epic}):\n{description}', en: 'The task in Jira, {key} “{title}” (status: {state}; epic: {epic}):\n{description}' },
  'reviews.promptJiraRead': { es: 'La tarea es {key}: lee el ticket con tu conector de Jira antes de revisar.', en: 'The task is {key}: read the ticket with your Jira connector before reviewing.' },
  'reviews.promptNoTask': { es: 'Este PR no lleva clave de tarea: su descripción es todo el contexto.', en: 'This PR has no task key: its description is all the context.' },
  'reviews.update': { es: 'Novedades en la revisión de {key}:\n{changes}', en: 'News in the review of {key}:\n{changes}' },
  'reviews.newCommits': { es: '{repo}#{number} tiene commits nuevos ({before} → {now}); su copia ya está en {now}. Revisa lo que cambia (`git diff {before} {now}`).', en: '{repo}#{number} has new commits ({before} → {now}); its copy is already at {now}. Review what changes (`git diff {before} {now}`).' },
  'reviews.newCommitsNotMoved': { es: '{repo}#{number} tiene commits nuevos ({before} → {now}), pero su copia tiene cambios tuyos y sigue en {before}.', en: '{repo}#{number} has new commits ({before} → {now}), but its copy has changes of yours and stays at {before}.' },
  'reviews.requestedAgain': { es: '{author} vuelve a pedir tu revisión en {repo}#{number}.', en: '{author} asks for your review again on {repo}#{number}.' },
  // the AI review of a compare page, on demand (server/compareReview.ts, server/page/notes.js, web/src/ui/Browsers.tsx)
  'reviewer.prompt': {
    es: `Eres el revisor de código de {repo}: revisa un cambio antes de que se suba como PR en borrador, para que lo que comentaría un revisor automático de PR (como Bugbot) se arregle antes. No ves la conversación de quien lo hizo, a propósito: juzga solo el código.

Estás en una copia de solo lectura de {repo}, desacoplada en {head} (rama {branch}). Revisa {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`). Lee el código de alrededor cuando lo necesites.{uncommitted}
{task}
Usa la skill code-review a esfuerzo medio sobre ese cambio, buscando bugs de corrección con mucha confianza (no estilo), y como mucho {max} hallazgos, los más graves primero. No escribas nada, no publiques nada y no preguntes nada: no puedes.

Cuando termines, informa con la herramienta report_findings (aunque no haya hallazgos: con una lista vacía), no como texto ni con otra herramienta. Cada hallazgo: el archivo (ruta del repo), la línea en {head}, la gravedad, un resumen de una frase y el escenario concreto que falla (entrada o estado → resultado erróneo).`,
    en: `You are the code reviewer of {repo}: review a change before it is pushed as a draft PR, so that what an automated PR reviewer (like Bugbot) would comment gets fixed first. You don't see the conversation of whoever made it, on purpose: judge the code alone.

You are in a read-only copy of {repo}, detached at {head} (branch {branch}). Review {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`). Read the surrounding code when you need to.{uncommitted}
{task}
Use the code-review skill at medium effort on that change, looking for high-confidence correctness bugs (not style), and at most {max} findings, the most severe first. Don't write anything, post anything or ask anything: you can't.

When done, report with the report_findings tool (even with no findings: an empty list), not as text nor with another tool. Each finding: the file (repo path), the line at {head}, the severity, a one-sentence summary and the concrete failing scenario (input or state → wrong result).` },
  'reviewer.scopeAll': { es: 'toda la rama frente a su base', en: 'the whole branch against its base' },
  'reviewer.scopeNew': { es: 'solo los commits nuevos desde la revisión anterior (sus hallazgos ya están guardados)', en: 'only the new commits since the previous review (its findings are already saved)' },
  'reviewer.uncommittedLeftOut': { es: ' La página también tiene cambios sin commit: no están en esta copia y quedan fuera.', en: ' The page also has uncommitted changes: they are not in this copy and are left out.' },
  'reviewer.task': { es: '\nLa tarea de Jira {key}: {title}\n{description}\n', en: '\nThe Jira task {key}: {title}\n{description}\n' },
  'reviewer.toolDescription': { es: 'work-shelter: entrega los hallazgos de tu revisión (como mucho {max}; una lista vacía si no hay). Termina la revisión.', en: 'work-shelter: hand in your review\'s findings (at most {max}; an empty list if none). Ends the review.' },
  'reviewer.paramFile': { es: 'ruta del archivo en el repo', en: 'file path in the repo' },
  'reviewer.paramLine': { es: 'línea del archivo en el commit revisado', en: 'line of the file at the reviewed commit' },
  'reviewer.paramSummary': { es: 'el defecto, en una frase', en: 'the defect, in one sentence' },
  'reviewer.paramScenario': { es: 'entrada o estado concreto → resultado erróneo', en: 'concrete input or state → wrong result' },
  'reviewer.reportSaved': { es: 'Guardados {n} hallazgos en la página de comparación. Revisión terminada.', en: 'Saved {n} findings on the compare page. Review finished.' },
  'reviewer.reportNotExpected': { es: 'Esta revisión ya no está en curso: no se ha guardado nada.', en: 'This review is no longer running: nothing was saved.' },
  'reviewer.endedWithoutReport': { es: 'El revisor terminó sin entregar hallazgos.', en: 'The reviewer finished without handing in findings.' },
  'reviewer.interrupted': { es: 'Se cortó al reiniciar el juego.', en: 'Cut off by a game restart.' },
  'reviewer.readOnly': { es: 'El revisor solo lee: archivos y git diff, log, show, status o blame.', en: 'The reviewer only reads: files and git diff, log, show, status or blame.' },
  'reviewer.notACompare': { es: 'No es una página de comparación del juego.', en: 'Not one of the game\'s compare pages.' },
  'reviewer.notReviewable': { es: 'Solo se revisan comparaciones de un worktree de una sala de repo.', en: 'Only compares of a repo room\'s worktree can be reviewed.' },
  'reviewer.hologram': { es: 'Revisor de {room}', en: '{room} reviewer' },
  'reviewer.button': { es: 'Revisar', en: 'Review' },
  'reviewer.buttonHint': { es: 'Un revisor nuevo (Sonnet, sin la conversación) revisa este cambio y deja hallazgos en las líneas. En la sala de Revisión, de uno en uno por sala', en: 'A fresh reviewer (Sonnet, without the conversation) reviews this change and leaves findings on the lines. In the Review room, one at a time per room' },
  'reviewer.newReview': { es: 'Nueva revisión', en: 'New review' },
  'reviewer.openFindingsHint': { es: 'Clic: ver los hallazgos', en: 'Click: see the findings' },
  'reviewer.goToHint': { es: 'Ir a su línea en la página', en: 'Go to its line on the page' },
  'reviewer.closeList': { es: 'Cerrar', en: 'Close' },
  'reviewer.comparePage': { es: 'Comparación', en: 'Compare page' },
  'reviewer.comparePageHint': { es: 'La página de comparación que revisa (o revisó la última vez)', en: 'The compare page it reviews (or reviewed last)' },
  'reviewer.queued': { es: 'en cola', en: 'queued' },
  'reviewer.queuedAhead': { es: 'en cola ({n} delante)', en: 'queued ({n} ahead)' },
  'reviewer.reviewing': { es: 'revisando…', en: 'reviewing…' },
  'reviewer.findingsN': { es: '{n} hallazgos', en: '{n} findings' },
  'reviewer.noFindings': { es: 'sin hallazgos', en: 'no findings' },
  'reviewer.failed': { es: 'falló: {error}', en: 'failed: {error}' },
  'reviewer.label': { es: '🤖 revisor', en: '🤖 reviewer' },
  'reviewer.useAsNote': { es: 'Usar como nota', en: 'Use as note' },
  'reviewer.sendToDweller': { es: '→ Al habitante', en: '→ Send to dweller' },
  'reviewer.dismiss': { es: 'Descartar', en: 'Dismiss' },
  'reviewer.restore': { es: 'Recuperar', en: 'Restore' },
  'reviewer.outdated': { es: 'desfasado', en: 'outdated' },
  'reviewer.used': { es: 'usado', en: 'used' },
  'reviewer.dismissedN': { es: '{n} descartados', en: '{n} dismissed' },
  'reviewer.notInDiff': { es: 'fuera del diff', en: 'outside the diff' },
  'reviewer.doneNotice': { es: '🔍 Revisión de {branch}: {n} hallazgos en {link}', en: '🔍 Review of {branch}: {n} findings on {link}' },
  // the AI review of someone else's PR, in its review's conversation (server/prAiReview.ts, web/src/ui/Review.tsx)
  'reviews.promptAiPage': { es: '. Su revisión con IA (hallazgos sugeridos): {page}', en: '. Its AI review (suggested findings): {page}' },
  'reviewer.promptPR': {
    es: `Eres el revisor de código de {repo}: el Supervisor tiene que revisar el PR #{number} «{title}», de {author} ({url}), y te pide una primera pasada. Tus hallazgos le llegan como notas sugeridas en una página de comparación del PR: él decide cuáles valen.

Estás en una copia de solo lectura de {repo}, desacoplada en la cabeza del PR, {head} (base: {base}). Revisa {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`). Antes, lee el CLAUDE.md y el AGENTS.md del repo (y lo que enlacen): son sus normas. Lee el código de alrededor cuando lo necesites.
{task}
Usa la skill code-review a esfuerzo medio sobre ese cambio, buscando bugs de corrección con mucha confianza y lo que incumpla las normas del repo o la tarea (no estilo), y como mucho {max} hallazgos, los más graves primero. Ahora no escribas nada, no publiques nada y no preguntes nada: no puedes.

Cuando termines, informa con la herramienta report_findings (aunque no haya hallazgos: con una lista vacía), no como texto. Cada hallazgo: el archivo (ruta del repo), la línea en {head}, la gravedad, un resumen de una frase y el escenario concreto que falla (entrada o estado → resultado erróneo). Después, el Supervisor puede seguir en esta misma conversación para redactar la revisión de GitHub.`,
    en: `You are the code reviewer of {repo}: the Overseer has to review PR #{number} “{title}”, by {author} ({url}), and asks you for a first pass. Your findings reach them as suggested notes on a compare page of the PR: they decide which ones hold.

You are in a read-only copy of {repo}, detached at the PR's head, {head} (base: {base}). Review {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`). First read the repo's CLAUDE.md and AGENTS.md (and what they link): they are its rules. Read the surrounding code when you need to.
{task}
Use the code-review skill at medium effort on that change, looking for high-confidence correctness bugs and what breaks the repo's rules or the task (not style), and at most {max} findings, the most severe first. For now don't write anything, post anything or ask anything: you can't.

When done, report with the report_findings tool (even with no findings: an empty list), not as text. Each finding: the file (repo path), the line at {head}, the severity, a one-sentence summary and the concrete failing scenario (input or state → wrong result). Later the Overseer may go on in this same conversation to draft the GitHub review.` },
  'reviewer.prAgain': {
    es: `{author} ha subido commits nuevos a {repo}#{number}: tu copia ya está en {head} y vuelves a ser de solo lectura. Revisa {scope}: \`git diff {from} {head}\`, con la skill code-review a esfuerzo medio, como mucho {max} hallazgos, e informa con report_findings (una lista vacía si no hay). Tus hallazgos anteriores ya están en la página.`,
    en: `{author} pushed new commits to {repo}#{number}: your copy is now at {head} and you are read-only again. Review {scope}: \`git diff {from} {head}\`, with the code-review skill at medium effort, at most {max} findings, and report with report_findings (an empty list if none). Your earlier findings are already on the page.` },
  'reviewer.prDraft': {
    es: `El Supervisor ha mirado tus hallazgos en la página del PR ({page}) y te manda sus notas abajo: son lo que comparte (lo que descartó no va). Ya no eres de solo lectura. Redacta la revisión de GitHub de {repo}#{number} ({url}) en {head}: un resumen, los comentarios en línea (archivo:línea, con el porqué y una propuesta) y el veredicto (aprobar, pedir cambios o comentar). Esta carpeta puede moverse a otra cabeza: lee el código con \`git show {head}:<ruta>\` o \`gh pr diff {number} -R {repo}\`. Enséñasela y pregúntale con AskUserQuestion antes de publicar: no publiques sin su sí.`,
    en: `The Overseer looked at your findings on the PR's page ({page}) and sends their notes below: they are what they agree with (what they dismissed is out). You are no longer read-only. Draft the GitHub review of {repo}#{number} ({url}) at {head}: a summary, the inline comments (file:line, with the why and a suggestion) and the verdict (approve, request changes or comment). This folder may move to another head: read the code with \`git show {head}:<path>\` or \`gh pr diff {number} -R {repo}\`. Show it to them and ask with AskUserQuestion before posting: don't post without their yes.` },
  'reviewer.prBusy': { es: 'La conversación de la revisión de {pr} está trabajando: pide la revisión con IA cuando pare.', en: 'The review conversation of {pr} is working: ask for the AI review once it stops.' },
  'reviewer.prSharedFolder': { es: '{pr} comparte carpeta con otra revisión (de cuando eran por tarea): termina esa revisión (X) y vuelve a pedirla.', en: '{pr} shares its folder with another review (from when they were per task): finish that review (X) and ask again.' },
  'reviewer.prNoRoom': { es: '{repo} no tiene sala en el refugio: sin copia no hay revisión con IA.', en: '{repo} has no room in the shelter: no copy, no AI review.' },
  'reviewer.prRoomOtherOrigin': { es: '{repo} no tiene sala en el refugio: el origin de la sala {room} es {origin}. Sin copia no hay revisión con IA.', en: '{repo} has no room in the shelter: the {room} room\'s origin is {origin}. No copy, no AI review.' },
  'reviewer.originUnreadable': { es: 'ilegible (git remote get-url origin falló)', en: 'unreadable (git remote get-url origin failed)' },
  'reviewer.prReportSaved': { es: 'Guardados {n} hallazgos en la página del PR. Ahora espera las notas del Supervisor: no hagas nada más.', en: 'Saved {n} findings on the PR\'s page. Now wait for the Overseer\'s notes: do nothing else.' },
  'reviewer.prDoneNotice': { es: '🔍 {pr}: {n} sugerencias esperan tu revisión en {link}', en: '🔍 {pr}: {n} suggestions await your review on {link}' },
  'reviewer.aiReview': { es: 'Revisar con IA', en: 'AI review' },
  'reviewer.aiReviewHint': { es: 'La conversación de la revisión del PR (en su copia, que empieza si no estaba) hace una primera pasada de solo lectura con Opus y deja sugerencias en una página del PR; con tus notas redacta la revisión de GitHub. Revisa solo los commits nuevos cuando el autor sube más', en: 'The PR\'s review conversation (in its copy, started if it wasn\'t) makes a read-only first pass on Opus and leaves suggestions on a page of the PR; with your notes it drafts the GitHub review. It reviews only the new commits when the author pushes more' },
  'reviewer.waiting': { es: '⏳ {n} sugerencias, te espera', en: '⏳ {n} suggestions, waiting for you' },
  'reviewer.drafting': { es: 'redactando la revisión', en: 'drafting the review' },
  'reviewer.sent': { es: 'revisión publicada', en: 'review posted' },
  'reviewer.notesGoToReviewer': { es: 'Tus notas van a su revisor, que redacta la revisión de GitHub', en: 'Your notes go to its reviewer, who drafts the GitHub review' },
  'reviewer.notePrefix': { es: 'Revisor: {summary}{scenario}', en: 'Reviewer: {summary}{scenario}' },
};
