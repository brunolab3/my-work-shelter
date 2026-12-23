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
  'reviews.openRoomHint': { es: 'Su repo no tiene sala: lo clona de GitHub, lo convierte en sala y empieza la revisión con IA', en: 'Its repo has no room: clones it from GitHub, makes it a room and starts the AI review' },
  'reviews.conversation': { es: '💬 abrir conversación', en: '💬 open conversation' },
  'reviews.conversationHint': { es: 'La conversación de esta revisión en el intercomunicador: la abierta, o la última para retomarla con su historial', en: 'This review\'s conversation in the intercom: the open one, or the last one to resume with its history' },
  'reviews.noConversationYet': { es: 'Esta revisión aún no tiene conversación', en: 'This review has no conversation yet' },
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
  'reviews.workLeft': { es: 'La revisión {key} tiene trabajo sin enviar: {what}. ¿La quito igualmente?', en: 'The review {key} has work not sent: {what}. Remove it anyway?' },
  'reviews.leftChanges': { es: 'cambios en su copia ({where})', en: 'changes in its copy ({where})' },
  'reviews.leftFiles': { es: 'archivos en su carpeta ({where})', en: 'files in its folder ({where})' },
  'reviews.leftDraft': { es: 'un borrador de revisión sin publicar', en: 'a review draft not posted' },
  'reviews.removeAnyway': { es: 'Quitarla', en: 'Remove it' },
  'reviews.keep': { es: 'Dejarla', en: 'Keep it' },
  'reviews.staleCleanup': { es: 'Hay {n} copias de revisión que sobran en la sala de Revisión:\n{list}\n¿Las quito? Las que tengan cambios te lo preguntarán antes.', en: 'There are {n} review copies left over in the Review room:\n{list}\nRemove them? Any with changes in it will ask you first.' },
  'reviews.staleGone': { es: '{key} «{title}»: su PR está fusionado o cerrado', en: '{key} “{title}”: its PR is merged or closed' },
  'reviews.staleEmpty': { es: '{key} «{title}»: su PR está fusionado o cerrado, y la revisión está vacía', en: '{key} “{title}”: its PR is merged or closed, and the review is empty' },
  'reviews.staleReviewer': { es: 'el revisor de comparaciones de {room}: la tarea que revisó ya terminó', en: "{room}'s compare reviewer: the task it reviewed is finished" },
  'reviews.staleRemove': { es: 'Quitarlas', en: 'Remove them' },
  'reviews.retired': { es: 'Revisión {key} terminada: su copia y su holograma se han ido.', en: 'Review {key} done: its copy and its hologram are gone.' },
  // to the review's conversation
  'reviews.prompt': {
    es: `Revisa para el Supervisor el PR {key} de otra persona:
{pr}

{jira}

- Antes, lee el CLAUDE.md y el AGENTS.md del repo (y lo que enlacen): son sus normas. Después el diff contra su base (\`git diff origin/<base>...HEAD\` en su copia, o \`gh pr diff {number} -R {repo}\`), la descripción y las conversaciones del PR (\`gh pr view {number} -R {repo} --comments\`), y comprueba que cumple la tarea.
- Qué entregas: su página de revisión, con la herramienta save_review_draft: el veredicto (COMMENT, APPROVE o REQUEST_CHANGES), los comentarios en línea, el resumen, tus preguntas y tus notas para el Supervisor. Enlázala en tu respuesta; con cada cambio, guárdala entera otra vez.
- Todo lo que pueda señalar código va como comentario en sus líneas (archivo relativo al repo y línea o rango del diff en la cabeza del PR), no en el resumen. Cada comentario, para una persona: conciso, claro y fácil de leer; el problema, por qué importa y la propuesta, tan largo como haga falta y no más, sin preámbulo ni repetir el código.
- El resumen no cuenta qué hace el PR (el autor lo sabe): solo el motivo del veredicto y lo que cruza comentarios, conciso y claro, o nada si los comentarios lo dicen todo.
- Lo que es para el Supervisor y no para el autor (contexto, dudas, qué comprobaste, riesgos que sopesar) va en las notas, nunca en el resumen ni en los comentarios.
- No publicas nada: el Supervisor decide en la página qué se publica, y post_review publica solo esa lista tras su visto bueno.`,
    en: `Review someone else's PR {key} for the Overseer:
{pr}

{jira}

- First read the repo's CLAUDE.md and AGENTS.md (and what they link): they are its rules. Then the diff against its base (\`git diff origin/<base>...HEAD\` in its copy, or \`gh pr diff {number} -R {repo}\`), the PR's description and conversations (\`gh pr view {number} -R {repo} --comments\`), and check that it does the task.
- What you deliver: its review page, with the save_review_draft tool: the verdict (COMMENT, APPROVE or REQUEST_CHANGES), the inline comments, the summary, your questions and your notes for the Overseer. Link it in your reply; on every change, save it whole again.
- Everything that can point at code goes as an inline comment on its lines (repo-relative file and a line or range in the diff at the PR's head), not in the summary. Each comment for a person: concise, clear and easy to read; the problem, why it matters and the suggestion, as long as needed and no longer, no preamble, no restating the code.
- The summary doesn't describe what the PR does (the author knows): only the verdict's reason and what spans comments, concise and clear, or nothing when the comments say it all.
- What is for the Overseer and not the author (context, doubts, what you checked, risks to weigh) goes in the notes, never in the summary or the comments.
- You post nothing: the Overseer decides on the page what gets posted, and post_review posts only that list after their OK.`,
  },
  'reviews.promptPR': { es: '- {repo}#{number} «{title}», de {author} ({url}): {base} ← {branch}, cabeza {head}. Copia: {where}', en: '- {repo}#{number} “{title}”, by {author} ({url}): {base} ← {branch}, head {head}. Copy: {where}' },
  'reviews.promptHere': { es: 'esta carpeta, un repositorio aparte separado en su cabeza (sin rama local)', en: 'this folder, a separate repository detached at its head (no local branch)' },
  'reviews.promptNoWorktree': { es: 'ninguna (su repo no tiene sala en el refugio): revisa el diff, `gh pr diff {number} -R {repo}`, y lee archivos con `gh api`', en: 'none (its repo has no room in the shelter): review the diff, `gh pr diff {number} -R {repo}`, and read files with `gh api`' },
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

Estás en una copia de solo lectura de {repo}, desacoplada en {head} (rama {branch}). Revisa {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`). Lee el código de alrededor cuando lo necesites, con Read, Grep y Glob: Bash solo admite un git diff, log, show, status o blame por llamada (sin tuberías, \`;\` ni \`cd\`).{uncommitted}
{task}
Usa la skill code-review a esfuerzo medio sobre ese cambio, buscando bugs de corrección con mucha confianza (no estilo), y como mucho {max} hallazgos, los más graves primero. No escribas nada, no publiques nada y no preguntes nada: no puedes.

Cuando termines, informa con la herramienta report_findings (aunque no haya hallazgos: con una lista vacía), no como texto ni con otra herramienta. Cada hallazgo: el archivo (ruta del repo), la línea en {head}, la gravedad, un resumen de una frase y el escenario concreto que falla (entrada o estado → resultado erróneo).`,
    en: `You are the code reviewer of {repo}: review a change before it is pushed as a draft PR, so that what an automated PR reviewer (like Bugbot) would comment gets fixed first. You don't see the conversation of whoever made it, on purpose: judge the code alone.

You are in a read-only copy of {repo}, detached at {head} (branch {branch}). Review {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`). Read the surrounding code when you need to, with Read, Grep and Glob: Bash only takes one git diff, log, show, status or blame per call (no pipes, \`;\` or \`cd\`).{uncommitted}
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
  'reviewer.timedOut': { es: 'Seguía revisando a los {min} minutos: se ha parado.', en: 'Still reviewing after {min} minutes: stopped.' },
  'reviewer.preparing': { es: 'preparando la copia…', en: 'preparing the copy…' },
  'reviewer.elapsed': { es: '{text} · {time}', en: '{text} · {time}' },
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
  'reviewer.toRequester': {
    es: '🔍 La revisión de IA de tu página de comparación ({branch}) encontró {n}:\n{findings}\n\nPágina: [{page}]({page}). Es orientativa: arregla lo que proceda; el push no la espera.',
    en: '🔍 The AI review of your compare page ({branch}) found {n}:\n{findings}\n\nPage: [{page}]({page}). Advisory: fix what applies; the push does not wait for it.' },
  'reviewer.toRequesterNone': { es: '🔍 La revisión de IA de tu página de comparación ({branch}) no encontró nada: [{page}]({page}).', en: '🔍 The AI review of your compare page ({branch}) found nothing: [{page}]({page}).' },
  'reviewer.toRequesterFailed': { es: '🔍 La revisión de IA de tu página de comparación no terminó ({error}): [{page}]({page}).', en: '🔍 The AI review of your compare page did not finish ({error}): [{page}]({page}).' },
  'reviewer.doneNotice': { es: '🔍 Revisión de {branch}: {n} hallazgos en {link}', en: '🔍 Review of {branch}: {n} findings on {link}' },
  // the AI review of someone else's PR, in its review's conversation (server/prAiReview.ts, web/src/ui/Review.tsx)
  'reviews.promptAiPage': { es: '. Su revisión con IA (hallazgos sugeridos): {page}', en: '. Its AI review (suggested findings): {page}' },
  'reviewer.promptPR': {
    es: `Revisa para el Supervisor el PR {repo}#{number} «{title}», de {author} ({url}): {branch} sobre {base}, cabeza {head}.
- El código: una copia de solo lectura del PR en {head}, en {folder}. Revisa {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`); su página de comparación es {page}. Antes, lee el CLAUDE.md y el AGENTS.md del repo: son sus normas.
{task}
- Cómo: la skill code-review a esfuerzo medio, bugs de corrección con mucha confianza y lo que incumpla las normas del repo o la tarea (no estilo); como mucho {max} hallazgos, los más graves primero.
- Qué entregas, en este orden: (1) la página de revisión con save_review_draft, completa por sí sola: el veredicto (COMMENT, APPROVE o REQUEST_CHANGES), cada comentario en línea con su archivo y su línea en {head}, el resumen, y tus preguntas y notas para el Supervisor (la herramienta dice cómo) (sin comentarios, una página que lo diga); (2) después, report_findings con los hallazgos (una lista vacía si no hay), no como texto.
- No publicas nada: el Supervisor decide en la página qué se publica.`,
    en: `Review PR {repo}#{number} “{title}”, by {author} ({url}), for the Overseer: {branch} into {base}, head {head}.
- The code: a read-only copy of the PR at {head}, in {folder}. Review {scope}: \`git diff {from} {head}\` (commits: \`git log {from}..{head}\`); its compare page is {page}. First read the repo's CLAUDE.md and AGENTS.md: they are its rules.
{task}
- How: the code-review skill at medium effort, high-confidence correctness bugs and what breaks the repo's rules or the task (not style); at most {max} findings, the most severe first.
- What you deliver, in this order: (1) the review page with save_review_draft, complete on its own: the verdict (COMMENT, APPROVE or REQUEST_CHANGES), each inline comment with its file and line at {head}, the summary, and your questions and notes for the Overseer (the tool says how) (with no comments, a page that says so); (2) then report_findings with the findings (an empty list if none), not as text.
- You post nothing: the Overseer decides on the page what gets posted.` },
  'reviewer.prAgain': {
    es: `{author} ha subido commits nuevos a {repo}#{number}: tu copia ya está en {head} y vuelves a ser de solo lectura. Revisa {scope}: \`git diff {from} {head}\`, con la skill code-review a esfuerzo medio, como mucho {max} hallazgos. Después guarda otra vez la página de revisión entera con save_review_draft (ya en {head}) e informa con report_findings (una lista vacía si no hay). No publicas nada. Tus hallazgos anteriores ya están en la página.`,
    en: `{author} pushed new commits to {repo}#{number}: your copy is now at {head} and you are read-only again. Review {scope}: \`git diff {from} {head}\`, with the code-review skill at medium effort, at most {max} findings. Then save the review page again, whole, with save_review_draft (now at {head}) and report with report_findings (an empty list if none). You post nothing. Your earlier findings are already on the page.` },
  'reviewer.prDraft': {
    es: `El Supervisor ha mirado tus hallazgos en la página del PR ({page}) y te manda sus notas abajo: son lo que comparte (lo que descartó no va). Ya no eres de solo lectura. Redacta la revisión de GitHub de {repo}#{number} ({url}) en {head}: los comentarios en línea, el veredicto (aprobar, pedir cambios o comentar), un resumen breve y tus notas para el Supervisor (la herramienta dice cómo). Esta carpeta puede moverse a otra cabeza: lee el código con \`git show {head}:<ruta>\` o \`gh pr diff {number} -R {repo}\`. Guárdala con la herramienta save_review_draft (el resumen, el veredicto y cada comentario con su archivo y línea en {head}): el Supervisor la ve en su página de revisión, con el código de cada comentario, y decide cuáles se publican. Si necesitas que te aclare algo antes de escribir los comentarios, pon tus preguntas en \`questions\` de esa herramienta: te llegan sus respuestas desde la página. Cada cambio, vuelve a guardarla entera. Para publicar, usa post_review: le pide su visto bueno sobre la lista exacta y publica solo esa; no publiques con gh mientras haya un borrador.`,
    en: `The Overseer looked at your findings on the PR's page ({page}) and sends their notes below: they are what they agree with (what they dismissed is out). You are no longer read-only. Draft the GitHub review of {repo}#{number} ({url}) at {head}: the inline comments, the verdict (approve, request changes or comment), a short summary and your notes for the Overseer (the tool says how). This folder may move to another head: read the code with \`git show {head}:<path>\` or \`gh pr diff {number} -R {repo}\`. Save it with the save_review_draft tool (the summary, the verdict and each comment with its file and line at {head}): the Overseer sees it on its review page, with each comment's code, and decides which ones get posted. If you need them to clarify something before you write the comments, put your questions in that tool's \`questions\`: their answers reach you from the page. On every change, save it whole again. To post, use post_review: it asks for their OK on the exact list and posts only that; don't post with gh while there is a draft.` },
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
  // a PR's review page: the GitHub review its AI review drafts, as it would be posted (server/reviewPage.ts, server/prAiReview.ts)
  'reviews.page.title': { es: 'Revisión de {pr}', en: 'Review of {pr}' },
  'reviews.page.open': { es: '📝 página de revisión', en: '📝 review page' },
  'reviews.page.action': { es: '📝 Página de revisión de {pr}', en: '📝 Review page of {pr}' },
  'reviews.page.openHint': { es: 'La revisión de GitHub que redacta: resumen, comentarios con su código, lo que se publica y sus preguntas', en: 'The GitHub review it drafts: summary, comments with their code, what gets posted and its questions' },
  'reviews.page.at': { es: 'en {head}', en: 'at {head}' },
  'reviews.page.updated': { es: 'actualizada {when}', en: 'updated {when}' },
  'reviews.page.series': { es: 'Serie de PR', en: 'PR series' },
  'reviews.page.waitsFor': { es: 'Va encima de (se fusionan antes):', en: 'Stacked on (merged first):' },
  'reviews.page.blocks': { es: 'Esperan a este:', en: 'Waiting for this one:' },
  'reviews.page.seriesHint': { es: 'Un comentario sobre código de otro PR de la serie va en ese PR.', en: 'A comment on code of another PR in the series belongs on that PR.' },
  'reviews.page.questions': { es: 'Preguntas del revisor ({n})', en: 'Reviewer\'s questions ({n})' },
  'reviews.page.noQuestions': { es: 'Sin preguntas.', en: 'No questions.' },
  'reviews.page.answerPlaceholder': { es: 'Tu respuesta', en: 'Your answer' },
  'reviews.page.saveAnswer': { es: 'Guardar respuesta', en: 'Save answer' },
  'reviews.page.answerSaved': { es: 'guardada, sin mandar', en: 'saved, not sent' },
  'reviews.page.answerSent': { es: 'mandada', en: 'sent' },
  'reviews.page.sendAnswers': { es: 'Mandar respuestas al revisor ({n})', en: 'Send answers to the reviewer ({n})' },
  'reviews.page.summary': { es: 'Resumen', en: 'Summary' },
  'reviews.page.noSummary': { es: 'Sin resumen.', en: 'No summary.' },
  'reviews.page.whatPosts': { es: 'Lo que se publica', en: 'What gets posted' },
  'reviews.page.willPostN': { es: 'Se publican {n} de {of} comentarios ({event}):', en: '{n} of {of} comments get posted ({event}):' },
  'reviews.page.okNamesList': { es: 'Solo esta lista, tras tu OK.', en: 'Only this list, after your OK.' },
  'reviews.page.askToPost': { es: 'Pedir al revisor que publique', en: 'Ask the reviewer to post' },
  'reviews.page.posted': { es: 'Publicada con {n} comentarios ({when})', en: 'Posted with {n} comments ({when})' },
  'reviews.page.onGitHub': { es: 'verla en GitHub', en: 'see it on GitHub' },
  'reviews.page.comments': { es: 'Comentarios ({n})', en: 'Comments ({n})' },
  'reviews.page.noComments': { es: 'Sin comentarios en línea.', en: 'No inline comments.' },
  'reviews.page.willPost': { es: 'se publica', en: 'will post' },
  'reviews.page.keptHere': { es: 'se queda aquí', en: 'kept here' },
  'reviews.page.keep': { es: 'Guardar aquí', en: 'Keep here' },
  'reviews.page.post': { es: 'Publicar', en: 'Post it' },
  'reviews.page.outside': { es: 'Esta línea no está en el diff del PR: GitHub no lo admite como comentario en línea y no se publica así. Pide al revisor que lo ancle a una línea del diff.', en: 'This line is not in the PR\'s diff: GitHub won\'t take it as an inline comment, so it doesn\'t get posted like this. Ask the reviewer to anchor it on a line of the diff.' },
  'reviews.page.outsideShort': { es: 'fuera del diff', en: 'outside the diff' },
  'reviews.page.unread.file': { es: 'No se pudo leer ese archivo en la cabeza del borrador (¿ruta relativa al repo?).', en: 'That file could not be read at the draft\'s head (a repo-relative path?).' },
  'reviews.page.unread.line': { es: 'Ese archivo no tiene esa línea en la cabeza del borrador.', en: 'That file has no such line at the draft\'s head.' },
  'reviews.page.savedFix': { es: 'Corrige y vuelve a guardar (archivo relativo al repo, líneas del diff en la cabeza):\n{list}', en: 'Fix these and save again (repo-relative file, lines in the diff at the head):\n{list}' },
  'reviews.page.notes': { es: 'Notas para ti ({n})', en: 'Notes for you ({n})' },
  'reviews.page.notesHint': { es: 'Del revisor para ti: no se publican ni hace falta responderlas.', en: 'From the reviewer to you: never posted, no answer needed.' },
  'reviews.page.eventComment': { es: 'comentar', en: 'comment' },
  'reviews.page.eventApprove': { es: 'aprobar', en: 'approve' },
  'reviews.page.eventRequestChanges': { es: 'pedir cambios', en: 'request changes' },
  'reviews.page.cannot.none': { es: 'No hay borrador: guárdalo antes con save_review_draft.', en: 'There is no draft: save it first with save_review_draft.' },
  'reviews.page.cannot.empty': { es: 'No hay nada que publicar: ni resumen ni comentarios que se publiquen.', en: 'There is nothing to post: no summary and no comments that will post.' },
  'reviews.page.cannot.bodyNeeded': { es: 'Pedir cambios necesita un resumen.', en: 'Requesting changes needs a summary.' },
  'reviews.page.notAReview': { es: 'Esta conversación no está en la carpeta de la revisión de un PR: no hay página de revisión.', en: 'This conversation is not in a PR review\'s folder: there is no review page.' },
  'reviews.page.saved': { es: 'Borrador guardado: {link} — se publican {n} de {of} comentarios; {questions} preguntas. Enlázala así en tu respuesta para que el Supervisor la abra en el juego, y espera sus respuestas o su visto bueno.', en: 'Draft saved: {link} — {n} of {of} comments will post; {questions} questions. Link it like this in your reply so the Overseer can open it in the game, and wait for their answers or OK.' },
  'reviews.page.savedInReview': { es: 'Página de revisión guardada: {link} — {of} comentarios; {questions} preguntas. Ahora informa con report_findings.', en: 'Review page saved: {link} — {of} comments; {questions} questions. Now report with report_findings.' },
  'reviews.page.gone': { es: 'Esa página de revisión ya no tiene borrador.', en: 'That review page has no draft any more.' },
  'reviews.page.noConversation': { es: 'La revisión no tiene conversación abierta: ábrela desde el tablero de Revisión.', en: 'The review has no open conversation: open it from the Review board.' },
  'reviews.page.answerItem': { es: '{n}. {question}\n→ {answer}', en: '{n}. {question}\n→ {answer}' },
  'reviews.page.postNow': { es: 'Publícala con post_review.', en: 'Post it with post_review.' },
  'reviews.page.alreadyPosted': { es: 'Este borrador ya está publicado. Para otra revisión, guarda uno nuevo con save_review_draft.', en: 'This draft is already posted. For another review, save a new one with save_review_draft.' },
  'reviews.page.noGitHub': { es: 'GitHub no está conectado: no se puede publicar.', en: 'GitHub is not connected: it can\'t be posted.' },
  'reviews.page.okTitle': { es: '¿Publicar {n} comentarios ({event}) en {pr}?', en: 'Post {n} comments ({event}) on {pr}?' },
  'reviews.page.changedWhileAsking': { es: 'La lista cambió mientras se pedía el visto bueno: no se ha publicado. Vuelve a usar post_review.', en: 'The list changed while the OK was asked: nothing was posted. Use post_review again.' },
  'reviews.page.postedTool': { es: 'Revisión publicada con {n} comentarios: {url}', en: 'Review posted with {n} comments: {url}' },
  'reviews.page.postFailed': { es: 'GitHub no aceptó la revisión: {error}. Corrige el borrador (p. ej. una línea fuera del diff) y vuelve a guardarlo.', en: 'GitHub did not take the review: {error}. Fix the draft (e.g. a line outside the diff) and save it again.' },
  'reviews.page.useTool': { es: 'Esta revisión tiene un borrador en su página: solo se publica con post_review, la lista que el Supervisor aprueba allí. Guarda los cambios con save_review_draft.', en: 'This review has a draft on its page: it is posted only with post_review, the list the Overseer OKs there. Save changes with save_review_draft.' },
  'reviews.page.toolSave': { es: 'Guarda (entero) el borrador de la revisión de GitHub de este PR en su página de revisión: resumen, veredicto, hasta {max} comentarios en línea, tus preguntas y tus notas para el Supervisor. No publica nada.', en: 'Saves (whole) the draft of this PR\'s GitHub review on its review page: summary, verdict, up to {max} inline comments, your questions and your notes for the Overseer. Posts nothing.' },
  'reviews.page.toolPost': { es: 'Publica en GitHub la revisión del borrador con solo los comentarios marcados «se publica», tras el visto bueno del Supervisor sobre esa lista.', en: 'Posts the draft\'s review on GitHub with only the comments marked “will post”, after the Overseer\'s OK on that list.' },
  'reviews.page.paramEvent': { es: 'El veredicto: COMMENT, APPROVE o REQUEST_CHANGES', en: 'The verdict: COMMENT, APPROVE or REQUEST_CHANGES' },
  'reviews.page.paramBody': { es: 'El resumen, en Markdown: solo el motivo del veredicto y lo que cruza comentarios, conciso y claro (vacío si los comentarios lo dicen todo); nunca qué hace el PR', en: 'The summary, in Markdown: only the verdict\'s reason and what spans comments, concise and clear (empty when the comments say it all); never what the PR does' },
  'reviews.page.paramLine': { es: 'La línea (la última, si es un rango) en la cabeza del borrador, en el lado nuevo del diff', en: 'The line (the last one, for a range) at the draft\'s head, on the new side of the diff' },
  'reviews.page.paramStart': { es: 'La primera línea, si el comentario abarca varias', en: 'The first line, if the comment spans several' },
  'reviews.page.paramComment': { es: 'El comentario, en Markdown, para una persona: conciso, claro y fácil de leer; el problema, por qué importa y la propuesta, tan largo como haga falta y no más, sin preámbulo ni repetir el código', en: 'The comment, in Markdown, for a person: concise, clear and easy to read; the problem, why it matters and the suggestion, as long as needed and no longer, no preamble, no restating the code' },
  'reviews.page.paramQuestions': { es: 'Lo que necesitas que el Supervisor te aclare antes de escribir los comentarios', en: 'What you need the Overseer to clarify before writing the comments' },
  'reviews.page.paramNotes': { es: 'Para el Supervisor, no para el autor (contexto, dudas, qué comprobaste, riesgos que sopesar): nunca se publican ni van en el resumen o los comentarios', en: 'For the Overseer, not the author (context, doubts, what you checked, risks to weigh): never posted, never in the summary or the comments' },
};
