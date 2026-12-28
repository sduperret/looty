package io.github.untypequicode.looty.ui

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.UnfoldMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.untypequicode.looty.AppState
import io.github.untypequicode.looty.R
import io.github.untypequicode.looty.api.Column as BoardColumn
import io.github.untypequicode.looty.api.MailMessage
import io.github.untypequicode.looty.api.MailTaskDraft
import io.github.untypequicode.looty.api.PendingMail
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** « Créer une tâche » depuis un message : titre, texte et pièces jointes proposés, rien n'est créé avant validation. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MailTaskSheet(state: AppState, message: MailMessage, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val account = remember { state.currentMailAccount?.id }
    var draft by remember { mutableStateOf<MailTaskDraft?>(null) }
    var title by remember { mutableStateOf("") }
    var boardId by remember { mutableStateOf(state.lastBoard?.takeIf { id -> state.boards.any { it.id == id } } ?: state.boards.firstOrNull()?.id) }
    var columns by remember { mutableStateOf<List<BoardColumn>>(emptyList()) }
    var columnId by remember { mutableStateOf<String?>(null) }
    var due by remember { mutableStateOf<LocalDate?>(null) }
    var files by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var pickDate by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        val acc = account ?: return@LaunchedEffect onDismiss()
        state.mailTaskDraft(acc, message)
            .onSuccess { d -> draft = d; title = d.title; files = d.attachments.map { it.index }.toSet() }
            .onFailure { Toast.makeText(ctx, errorText(ctx, it), Toast.LENGTH_LONG).show(); onDismiss() }
    }
    LaunchedEffect(boardId) {
        columnId = null
        columns = boardId?.let { state.columnsOf(it) }.orEmpty()
        columnId = columns.firstOrNull()?.id
    }

    fun submit() {
        val b = boardId ?: return
        val acc = account ?: return
        val d = draft ?: return
        if (title.isBlank() || busy) return
        busy = true
        scope.launch {
            state.createTask(b, title, due, assignMe = false, description = d.description, columnId = columnId)
                .onSuccess { id ->
                    val complete = files.isEmpty() || state.copyMailFiles(acc, message, id, files)
                    Toast.makeText(ctx, if (complete) R.string.share_saved else R.string.mail_task_files_failed, Toast.LENGTH_LONG).show()
                    onDismiss()
                }
                .onFailure { Toast.makeText(ctx, errorText(ctx, it), Toast.LENGTH_LONG).show() }
            busy = false
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = MaterialTheme.colorScheme.surfaceContainerHigh) {
        NoNavScrim()
        val d = draft
        if (d == null) {
            Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) { LoadingIndicatorCompat() }
            return@ModalBottomSheet
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp).imePadding()) {
            Text(displayCase(stringResource(R.string.new_task)), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(horizontal = 20.dp))
            OutlinedTextField(
                value = title, onValueChange = { title = it }, label = { Text(stringResource(R.string.task_title)) },
                shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp),
            )
            val text = remember(d) { Html.toPlain(d.description) }
            if (text.isNotBlank()) Text(text, maxLines = 5, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 20.dp))
            if ("images" in d.removed) Note(stringResource(R.string.mail_task_no_images))
            if ("text" in d.removed) Note(stringResource(R.string.mail_task_cut))
            Spacer(Modifier.height(12.dp))
            Picker(stringResource(R.string.board), state.boards.firstOrNull { it.id == boardId }?.name, state.boards.map { it.id to it.name }) { boardId = it }
            Picker(stringResource(R.string.mail_task_column), columns.firstOrNull { it.id == columnId }?.name, columns.map { it.id to it.name }) { columnId = it }
            SheetLabel(stringResource(R.string.due))
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LootyChip(stringResource(R.string.no_due), selected = due == null, onClick = { due = null })
                LootyChip(due?.let { dayLabel(it) } ?: stringResource(R.string.pick_date), selected = due != null, icon = Icons.Outlined.CalendarMonth, onClick = { pickDate = true })
            }
            if (d.attachments.isNotEmpty()) {
                SheetLabel(stringResource(R.string.mail_task_files))
                d.attachments.forEach { a ->
                    val toggle = { files = if (a.index in files) files - a.index else files + a.index }
                    Row(Modifier.fillMaxWidth().clickable(onClick = toggle).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = a.index in files, onCheckedChange = { toggle() })
                        Text(a.name, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                        Text(android.text.format.Formatter.formatShortFileSize(ctx, a.size), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 8.dp))
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 16.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
                Spacer(Modifier.width(8.dp))
                Button(onClick = ::submit, enabled = title.isNotBlank() && columnId != null && !busy) { Text(stringResource(R.string.create)) }
            }
        }
    }
    if (pickDate) {
        val picker = rememberDatePickerState(initialSelectedDateMillis = (due ?: LocalDate.now()).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { pickDate = false },
            confirmButton = { TextButton(onClick = { picker.selectedDateMillis?.let { due = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }; pickDate = false }) { Text("OK") } },
            dismissButton = { TextButton(onClick = { pickDate = false }) { Text(stringResource(R.string.cancel)) } },
        ) { DatePicker(picker) }
    }
}

@Composable
private fun Note(text: String) =
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 4.dp))

@Composable
private fun Picker(label: String, value: String?, options: List<Pair<String, String>>, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        LootyRow(
            label, onClick = { open = true }, modifier = Modifier.padding(horizontal = 4.dp),
            trailing = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(value ?: "–", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 200.dp))
                    Icon(Icons.Outlined.UnfoldMore, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (id, name) -> DropdownMenuItem(text = { Text(name) }, onClick = { onPick(id); open = false }) }
        }
    }
}

/** Mails envoyés à Looty dont l'expéditeur n'est pas prouvé : chacun attend « Créer la tâche » ou « Ignorer ». */
@Composable
fun PendingMails(state: AppState, mails: List<PendingMail>) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var picked by remember { mutableStateOf<Set<String>>(emptySet()) }
    val selection = mails.map { it.id }.filter { it in picked }

    fun decide(ids: List<String>, create: Boolean) {
        if (busy) return
        busy = true
        scope.launch {
            state.decideMails(ids, create)
                .onSuccess { r -> if (r.failed > 0) Toast.makeText(ctx, R.string.mail_confirm_failed, Toast.LENGTH_LONG).show() }
                .onFailure { Toast.makeText(ctx, errorText(ctx, it), Toast.LENGTH_LONG).show() }
            busy = false
        }
    }

    Column(Modifier.padding(bottom = 12.dp)) {
        SectionHeader(pluralStringResource(R.plurals.mail_to_confirm, mails.size, mails.size))
        Text(stringResource(R.string.mail_confirm_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 8.dp))
        if (selection.isNotEmpty()) Actions(stringResource(R.string.mail_confirm_create_n, selection.size), !busy, { decide(selection, true) }, { decide(selection, false) }, Modifier.padding(horizontal = 20.dp))
        mails.forEach { m ->
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row(Modifier.padding(start = if (mails.size > 1) 4.dp else 20.dp, end = 16.dp, top = 8.dp, bottom = 8.dp)) {
                if (mails.size > 1) Checkbox(checked = m.id in picked, onCheckedChange = { picked = if (it) picked + m.id else picked - m.id })
                Column(Modifier.weight(1f)) {
                    Text(m.subject.ifBlank { stringResource(R.string.no_subject) }, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text("${m.from_addr} → ${m.board_name ?: stringResource(R.string.mail_confirm_default_board)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (m.excerpt.isNotBlank()) Text(m.excerpt, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Actions(stringResource(R.string.mail_create_task), !busy, { decide(listOf(m.id), true) }, { decide(listOf(m.id), false) })
                }
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

@Composable
private fun Actions(create: String, enabled: Boolean, onCreate: () -> Unit, onIgnore: () -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = onCreate, enabled = enabled) { Text(create) }
        TextButton(onClick = onIgnore, enabled = enabled) { Text(stringResource(R.string.mail_confirm_ignore)) }
    }
}
