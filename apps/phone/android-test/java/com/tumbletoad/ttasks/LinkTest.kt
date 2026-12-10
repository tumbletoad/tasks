package com.tumbletoad.ttasks

import android.content.Intent
import android.os.ParcelFileDescriptor
import android.view.View
import android.view.ViewGroup
import android.view.inspector.WindowInspector
import android.widget.EditText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import expo.modules.ttaskslink.Failure
import expo.modules.ttaskslink.Scans
import expo.modules.ttaskslink.PinTrust
import expo.modules.ttaskslink.failureOf
import expo.modules.ttaskslink.openLink
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The installed app against the real service that tests/phone/emulator.ts runs on the computer: it
 * pushes the pairing code to the emulator and counts, on the computer's side, what each method makes
 * reach the listener. Each method is run on its own, in this order.
 */
@RunWith(AndroidJUnit4::class)
class LinkTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()

  /** The QR code's text the harness pushed, its addresses as the emulator reaches the computer. */
  private fun pairingText(): String {
    val fd = instrumentation.uiAutomation.executeShellCommand("cat $PAIRING_FILE")
    return ParcelFileDescriptor.AutoCloseInputStream(fd).use { it.readBytes().toString(Charsets.UTF_8) }.trim()
  }

  private fun pairing(): JSONObject = JSONObject(pairingText().removePrefix("TTASKS1:"))

  private sealed interface Event {
    data object Open : Event
    data class Message(val text: String) : Event
    data class Failed(val failure: Failure) : Event
  }

  private fun connect(addr: String, pin: String): Pair<WebSocket, LinkedBlockingQueue<Event>> {
    val events = LinkedBlockingQueue<Event>()
    val socket = openLink("wss://$addr/v1/link", pin) { trust: PinTrust ->
      object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
          events.add(Event.Open)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
          events.add(Event.Message(text))
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
          events.add(Event.Failed(failureOf(trust, t)))
        }
      }
    }
    return socket to events
  }

  private fun LinkedBlockingQueue<Event>.next(): Event =
    poll(20, TimeUnit.SECONDS) ?: throw AssertionError("nothing from the link in 20 s")

  /** Another key at the computer's address: the handshake fails on the pin, and nothing is sent. */
  @Test
  fun wrongPin() {
    val qr = pairing()
    val pin = qr.getString("pin")
    val other = (if (pin[0] == 'A') "B" else "A") + pin.substring(1)
    val (_, events) = connect(qr.getJSONArray("addrs").getString(0), other)
    assertEquals(Event.Failed(Failure.PIN), events.next())
  }

  /**
   * The screen a person meets: the app starts unpaired, Scan the code opens the scanner, the code
   * arrives there (from here, as an emulator has no camera to see it), the phone is named and
   * paired, and the screen says Connected.
   */
  @Test
  fun pairsThroughTheScreen() {
    val text = pairingText()
    val device = launch()
    shown(device, "Scan the code").click()
    // A phone that cannot see the computer's screen: the code, copied there, pasted here.
    val code = device.wait(Until.findObject(By.desc("Or type or paste the code")), WAIT_MS)
      ?: throw AssertionError("no field for the code")
    code.text = text
    picture(device, "code.png")
    shown(device, "Pair").click()
    shown(device, "Pair with Mira")
    val name = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: throw AssertionError("no field for the phone's name")
    name.text = "Emulator"
    picture(device, "name.png")
    shown(device, "Pair").click()
    shown(device, "Connected")
  }

  /**
   * The scanner's own path, from Browse once paired: what it reads (handed in from inside the app,
   * as an emulator's camera sees no code) and what is typed are read the same way, and a text that
   * is no pairing code says so.
   */
  @Test
  fun scannerReads() {
    val device = launch()
    shown(device, "Connected")
    place(device, "Browse").click()
    shown(device, "Scan a new code").click()
    shown(device, "Cancel")
    // The scanner listens from its first frame on: hand the text in until it answers.
    (1..20).firstNotNullOfOrNull {
      Scans.read("not a code")
      device.wait(Until.findObject(By.text("This is not a TTasks pairing code.")), 1_000L)
    } ?: failed(device, "the scanner did not say it read no pairing code")
    val code = device.wait(Until.findObject(By.desc("Or type or paste the code")), WAIT_MS)
      ?: failed(device, "no field for the code")
    code.text = "TTASKS1:nothing"
    shown(device, "Pair").click()
    shown(device, "This is not a TTasks pairing code.")
    // Cancel returns to the paired space, which opens on Today.
    shown(device, "Cancel").click()
    shown(device, "Connected")
    place(device, "Today")
  }

  /** Today: the task the computer added is checked off on the phone, and Undo shows for a moment. */
  @Test
  fun checksOff() {
    checkOff("Water the plants")
  }

  /** The same while the computer is away: the check-off waits, and says so. */
  @Test
  fun checksOffAway() {
    val device = launch()
    // The line goes on with how old the rows are.
    device.wait(Until.findObject(By.textStartsWith("Can't reach the computer.")), WAIT_MS)
      ?: throw AssertionError("the app did not say the computer is away")
    checkOff("Call the vet", device)
    shown(device, "1 change waits for the computer.")
  }

  /** A capture: the plus, a title and Add. The task goes to the computer, which puts it in the Inbox. */
  @Test
  fun captures() {
    val device = launch()
    shown(device, "Connected")
    val plus = device.wait(Until.findObject(By.desc("New task")), WAIT_MS)
      ?: throw AssertionError("no plus")
    plus.click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: throw AssertionError("no capture field")
    field.click()
    field.text = "Buy milk"
    // The sheet's Add, as a person taps it whether the keyboard is up or not.
    shown(device, "Add").click()
    shown(device, "Added to Inbox")
    picture(device, "capture.png")
  }

  /**
   * A task's card from Today: its note shows, then the note the computer adds while it is open (the
   * harness adds it once this test marks the card open), and Back returns to Today.
   */
  @Test
  fun opensCard() {
    val marker = instrumentation.targetContext.getExternalFilesDir(null)?.let { java.io.File(it, "card-open") }
    marker?.delete()
    val device = launch()
    shown(device, "Read the card").click()
    expand(device)
    readOn(device)
    shown(device, "First note on the card")
    marker?.writeText("")
    shown(device, "A note while the card is open")
    picture(device, "card.png")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Close")), WAIT_MS)) throw AssertionError("the card stayed open")
    shown(device, "Read the card")
    shown(device, "Focus")
  }

  /**
   * A task's card is a sheet from the foot at about two thirds, over the list: a drag up fills the
   * screen, a drag down brings it back to two thirds and another closes it; a tap above it closes
   * it, and so does Back. The card's Back bar tells where the sheet's top is.
   */
  @Test
  fun cardSheet() {
    val device = launch()
    val height = device.displayHeight
    fun atTwoThirds() = bar(device) in (height / 4)..(height / 2)

    shown(device, "Read the card").click()
    holds(device, "the card did not rise to two thirds", ::atTwoThirds)
    // The bar and the plus give the sheet the screen's foot.
    holds(device, "the bar stayed up under the sheet") { !device.hasObject(By.desc("Browse")) }
    shown(device, "Brief")
    shown(device, "P1")
    picture(device, "sheet.png")

    expand(device)
    picture(device, "sheet-full.png")
    drag(device, height * 45 / 100)
    holds(device, "a drag down did not bring the sheet back to two thirds", ::atTwoThirds)
    drag(device, height - 1)
    holds(device, "a second drag down did not close the sheet") { bar(device) == -1 }
    shown(device, "Read the card")

    shown(device, "Read the card").click()
    holds(device, "the card did not rise again", ::atTwoThirds)
    device.click(device.displayWidth / 2, height / 8)
    holds(device, "a tap above the sheet did not close it") { bar(device) == -1 }

    shown(device, "Read the card").click()
    holds(device, "the card did not rise a third time", ::atTwoThirds)
    device.pressBack()
    holds(device, "Back did not close the sheet") { bar(device) == -1 }
    shown(device, "Focus")
    place(device, "Browse")
  }

  /**
   * A page in the task's sheet: the card, scrolled to its sources, opens its page; Back returns to
   * the card where it was. A drag down and a tap above the sheet close it, a page in it too.
   */
  @Test
  fun pageInSheet() {
    val device = launch()
    val height = device.displayHeight
    val middle = device.displayWidth / 2
    shown(device, "Read the card").click()
    expand(device)
    readOn(device)
    shown(device, "Sources")
    picture(device, "sheet-sources.png")
    shown(device, "The card's page").click()
    shown(device, "The page's text.")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("The page's text.")), WAIT_MS)) failed(device, "Back left the page up")
    holds(device, "Back from the page did not return to the card at the full screen") { bar(device) in 0 until height / 6 }
    shown(device, "Sources")

    shown(device, "The card's page").click()
    shown(device, "The page's text.")
    drag(device, height * 45 / 100, "Back")
    holds(device, "a drag down did not bring the page's sheet to two thirds") {
      bar(device, "Back") in (height / 4)..(height / 2)
    }
    device.click(middle, height / 8)
    holds(device, "a tap above the page's sheet did not close it") { bar(device, "Back") == -1 && bar(device) == -1 }
    place(device, "Browse")
  }

  /**
   * The new task's sheet: the plus opens it with the title field and a hint of what can be typed;
   * a date, p2 and #Roses become chips and the task's place; Back closes the keyboard, then it.
   */
  @Test
  fun newTaskSheet() {
    val device = launch()
    shown(device, "Connected")
    val plus = device.wait(Until.findObject(By.desc("New task")), WAIT_MS)
      ?: failed(device, "no plus")
    plus.click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: failed(device, "no title field")
    shown(device, "Type a date (tomorrow, fri), p1 to p3, or #project.")
    // The bar and the plus give the sheet the screen's foot.
    holds(device, "the bar stayed up under the new task's sheet") { !device.hasObject(By.desc("Browse")) }
    picture(device, "new-task.png")
    field.text = "Water the roses tomorrow p2 #Roses"
    shown(device, "P2")
    shown(device, "Roses")
    shown(device, "Goes to Roses")
    picture(device, "new-task-chips.png")
    // Nothing is left kept for the tests after this one.
    field.text = ""
    holds(device, "Back did not close the new task's sheet") {
      val up = device.hasObject(By.clazz("android.widget.EditText"))
      if (up) device.pressBack()
      !up
    }
    place(device, "Browse")
  }

  /**
   * A note written while the computer is away: Send moves it beside the field, where it waits for
   * the computer. With the keyboard up, the first Back hides it and the sheet stays; the next closes
   * the sheet.
   */
  @Test
  fun writesNoteAway() {
    val device = launch()
    device.wait(Until.findObject(By.textStartsWith("Can't reach the computer.")), WAIT_MS)
      ?: failed(device, "the app did not say the computer is away")
    shown(device, "Answer the agent").click()
    shown(device, ASKS)
    val field = device.wait(Until.findObject(By.desc("Write a note")), WAIT_MS)
      ?: failed(device, "no field for a note")
    field.click()
    typeAsKeyboard(device, "Write a note", "Fixture answer from the phone")
    sendsOnce(device, "Write a note") { shown(device, "Send") }
    val noteWaits = "Waits for the computer: \u201cFixture answer from the phone\u201d"
    shown(device, noteWaits)
    if (device.findObjects(By.text(noteWaits)).size != 1) failed(device, "the note waits more than once")
    picture(device, "note-waits.png")
    // The keyboard up for the next note, as a person taps the field again.
    (device.findObject(By.desc("Write a note")) ?: failed(device, "the field for a note went")).click()
    holds(device, "the keyboard did not come up for the note") { keyboardUp() }
    device.pressBack()
    holds(device, "the first Back did not hide the keyboard") { !keyboardUp() }
    if (bar(device) == -1) failed(device, "the first Back closed the sheet with the keyboard up")
    device.pressBack()
    holds(device, "the next Back did not close the sheet") { bar(device) == -1 }
  }

  /**
   * With the computer there: the note written away is in the thread and the question it answers is
   * gone from the card. A note sent with the sheet open comes into its thread, in sight above the
   * field with the keyboard up, and the sheet stays.
   */
  @Test
  fun writesNoteHere() {
    val device = launch()
    shown(device, "Connected")
    shown(device, "Answer the agent").click()
    expand(device)
    shown(device, "Fixture answer from the phone")
    // Answered, the question leaves the top of the card; its words stay in the thread as the agent's.
    if (!device.wait(Until.gone(By.text(ASKS)), WAIT_MS)) {
      failed(device, "the question the note answers still waits on the card")
    }
    val note = "Fixture second note from the phone"
    val field = device.wait(Until.findObject(By.desc("Write a note")), WAIT_MS)
      ?: failed(device, "no field for a note")
    field.click()
    typeAsKeyboard(device, "Write a note", note)
    sendsOnce(device, "Write a note") { shown(device, "Send") }
    // How long the note stood in neither place, beside the field nor in the thread.
    val waits = "Waits for the computer: “$note”"
    val deadline = System.currentTimeMillis() + WAIT_MS
    var gap = 0L
    var since = -1L
    while (device.findObject(By.text(note)) == null) {
      val now = System.currentTimeMillis()
      if (now > deadline) failed(device, "the note did not come into the open sheet's thread")
      if (device.findObject(By.text(waits)) != null) since = -1L
      else if (since < 0) since = now
      else gap = maxOf(gap, now - since)
    }
    if (bar(device) == -1) failed(device, "the sheet closed when the note landed")
    if (device.findObjects(By.text(note)).size != 1) failed(device, "the note is in the thread more than once")
    // In sight, keyboard up: below the sheet's bar and above the field, not under it.
    holds(device, "the landed note is not in sight between the bar and the field") {
      val shownAt = device.findObject(By.text(note))?.visibleBounds
      val fieldAt = device.findObject(By.desc("Write a note"))?.visibleBounds
      keyboardUp() && shownAt != null && fieldAt != null &&
        shownAt.top > bar(device) && shownAt.bottom <= fieldAt.top
    }
    picture(device, "note-landed.png")
    seen("the note stood in neither place for at most $gap ms")
  }

  /**
   * A note that answers an agent's question, sent with the sheet open: the question's block above
   * the thread goes as the note lands, after Send scrolled, and the note still stands in sight.
   */
  @Test
  fun noteAnswersInSight() {
    val device = launch()
    shown(device, "Connected")
    shown(device, "Fixture asked again").click()
    expand(device)
    shown(device, ASKS)
    val note = "Fixture the short way over the stone bridge"
    val field = device.wait(Until.findObject(By.desc("Write a note")), WAIT_MS)
      ?: failed(device, "no field for a note")
    field.click()
    typeAsKeyboard(device, "Write a note", note)
    sendsOnce(device, "Write a note") { shown(device, "Send") }
    // Answered: the question's block goes from above the thread.
    if (!device.wait(Until.gone(By.text(ASKS)), WAIT_MS)) failed(device, "the question still waits")
    holds(device, "the note that answered is not in sight between the bar and the field") {
      val shownAt = device.findObject(inCard(By.text(note)))?.visibleBounds
      val fieldAt = device.findObject(By.desc("Write a note"))?.visibleBounds
      keyboardUp() && shownAt != null && fieldAt != null &&
        shownAt.top > bar(device) && shownAt.bottom <= fieldAt.top
    }
    picture(device, "note-answers.png")
  }

  /** A line for the harness's log: `am instrument` prints a status's stream text. */
  private fun seen(line: String) {
    val status = android.os.Bundle()
    status.putString(android.app.Instrumentation.REPORT_KEY_STREAMRESULT, "\nseen: $line\n")
    instrumentation.sendStatus(0, status)
  }

  /**
   * A task's steps in its sheet: the open ones with their check, the finished one quiet. One is
   * checked off there with Undo for a moment, one is added there and comes back from the computer,
   * and a step's title opens it in the same sheet: Back returns to its task, the next closes the
   * sheet.
   */
  @Test
  fun stepsInSheet() {
    val device = launch()
    shown(device, "Connected")
    // In the list, a subtask names its task.
    device.wait(
      Until.findObject(By.hasChild(By.text("Book the train")).hasChild(By.text("Plan the trip"))),
      WAIT_MS,
    ) ?: failed(device, "the subtask's row does not name its task")
    picture(device, "subtask-row.png")
    shown(device, "Plan the trip").click()
    expand(device)
    shown(device, "Subtasks")
    device.wait(Until.findObject(inSteps(By.text("Book the train"))), WAIT_MS)
      ?: failed(device, "an open step is not in the Steps")
    shown(device, "Renew the passport")
    val check = device.wait(Until.findObject(inSteps(By.desc("Done: Pack the bag"))), WAIT_MS)
      ?: failed(device, "no check for a step")
    check.click()
    shown(device, "Undo")
    val step = "Fixture step from the phone"
    addStep(device, step)
    // From Enter until it stands once with the open steps: how long it showed twice, or nowhere.
    val waits = "Waits for the computer: \u201c$step\u201d"
    val deadline = System.currentTimeMillis() + WAIT_MS
    var twice = 0L
    var nowhere = 0L
    var last = System.currentTimeMillis()
    while (true) {
      val now = System.currentTimeMillis()
      if (now > deadline) failed(device, "the step did not come to stand once with the open steps")
      // In the card's Steps only: Today's list under the sheet may show the step too.
      val waiting = device.findObject(inSteps(By.text(waits))) != null
      val shown = device.findObjects(inSteps(By.text(step))).size
      if (waiting && shown > 0 || shown > 1) twice += now - last
      if (!waiting && shown == 0) nowhere += now - last
      last = now
      if (!waiting && shown == 1) break
    }
    seen("a step just added showed twice for about $twice ms, and nowhere for about $nowhere ms")
    if (device.findObjects(inSteps(By.text(step))).size != 1) failed(device, "the subtask was added twice")
    holds(device, "the keyboard went down when the step was added") { keyboardUp() }
    device.pressBack()
    holds(device, "the first Back did not hide the keyboard") { !keyboardUp() }
    if (bar(device) == -1) failed(device, "the first Back closed the sheet with the keyboard up")
    picture(device, "steps.png")
    (device.wait(Until.findObject(inSteps(By.text("Book the train"))), WAIT_MS)
      ?: failed(device, "no step to open")).click()
    if (!device.wait(Until.gone(By.text("Renew the passport")), WAIT_MS)) {
      failed(device, "a step's title did not open it")
    }
    if (bar(device) == -1) failed(device, "the sheet closed when a step opened")
    // Checked off from its own card: done there, with its Undo, and the sheet stays.
    (device.wait(Until.findObject(inCard(By.desc("Done: Book the train"))), WAIT_MS)
      ?: failed(device, "no check on the step's card")).click()
    val undo = device.wait(Until.findObject(inCard(By.text("Undo"))), WAIT_MS)
      ?: failed(device, "no Undo on the card after its check-off")
    if (bar(device) == -1) failed(device, "the sheet closed at a check-off from its card")
    picture(device, "card-undo.png")
    undo.click()
    holds(device, "Undo on the card did not take the check-off back") {
      device.findObject(inCard(By.desc("Done: Book the train")))?.isChecked == false
    }
    device.pressBack()
    shown(device, "Renew the passport")
    if (bar(device) == -1) failed(device, "Back from a step closed the sheet")
    // Scrolled to its end, the card's last line stands clear above the note's field.
    reach(device, inCard(By.text("Nothing written yet.")))
    picture(device, "card-end.png")
    device.pressBack()
    holds(device, "the next Back did not close the sheet") { bar(device) == -1 }
  }

  /** With the computer away, a step added to a task waits in its Steps until the computer has it. */
  @Test
  fun addsStepAway() {
    val device = launch()
    device.wait(Until.findObject(By.textStartsWith("Can't reach the computer.")), WAIT_MS)
      ?: failed(device, "the app did not say the computer is away")
    shown(device, "Plan the trip").click()
    expand(device)
    addStep(device, "Fixture step written away")
    val waits = inSteps(By.text("Waits for the computer: \u201cFixture step written away\u201d"))
    reach(device, waits)
    if (device.findObjects(waits).size != 1) failed(device, "the subtask waits more than once")
    picture(device, "step-waits.png")
  }

  /** In the card in front: the list under the sheet shows the same titles. */
  private fun inCard(selector: androidx.test.uiautomator.BySelector) =
    selector.hasAncestor(By.res("card"))

  /** In the card's Steps: Today's list under the sheet shows the open steps too. */
  private fun inSteps(selector: androidx.test.uiautomator.BySelector) =
    selector.hasAncestor(By.res("steps"))

  /** "+ Subtask", its title, Add: the field empties for the next. */
  private fun addStep(device: UiDevice, title: String) {
    reach(device, inSteps(By.text("+ Subtask"))).click()
    val field = device.wait(Until.findObject(By.desc("New subtask of Plan the trip")), WAIT_MS)
      ?: failed(device, "no field for a step")
    holds(device, "the keyboard did not come up for the step") { keyboardUp() }
    typeAsKeyboard(device, "New subtask of Plan the trip", title)
    // Add, as a person taps it: a hardware Enter makes the field put the keyboard away itself.
    sendsOnce(device, "New subtask of Plan the trip") { reach(device, inSteps(By.text("Add"))) }
  }

  /**
   * What `selector` finds, scrolled into sight above the note's field at the sheet's foot as a
   * finger scrolls the card: a tap lower down lands on the field that floats over the card.
   */
  private fun reach(device: UiDevice, selector: androidx.test.uiautomator.BySelector): UiObject2 {
    val density = instrumentation.targetContext.resources.displayMetrics.density
    repeat(6) {
      val target = device.wait(Until.findObject(selector), WAIT_MS)
        ?: failed(device, "nothing in the card to reach")
      val foot = device.findObject(By.desc("Write a note"))?.visibleBounds?.top ?: device.displayHeight
      if (target.visibleBounds.bottom <= foot) return target
      // From just above the field upward, on the card: never on the field or the keyboard.
      val from = foot - (16 * density).toInt()
      device.swipe(device.displayWidth / 2, from, device.displayWidth / 2, from - device.displayHeight / 4, 40)
      device.waitForIdle()
    }
    failed(device, "it did not come above the note's field")
  }

  /**
   * Taps what `button` finds after words were typed into the field read as `desc`: the field is
   * empty after, exactly, and a second tap does nothing (the caller counts what was written).
   */
  private fun sendsOnce(device: UiDevice, desc: String, button: () -> UiObject2) {
    button().click()
    holds(device, "the keyboard went down at the tap") { keyboardUp() }
    holds(device, "the field kept its words after the tap") { wordsIn(desc) == "" }
    // A second tap, on a button greyed now, does nothing: no words, and the keyboard stays.
    button().click()
    device.waitForIdle()
    if (wordsIn(desc) != "") failed(device, "the field has words again after a second tap")
    if (!keyboardUp()) failed(device, "the keyboard went down at a second tap")
  }

  /**
   * Types `words` into the field read as `desc`, then lets the keyboard take its last word up as it
   * does while it suggests: unfinished, through the keyboard's own connection to the field. A cursor
   * put at the end of a word is what makes it do so.
   */
  private fun typeAsKeyboard(device: UiDevice, desc: String, words: String) {
    val target = device.wait(Until.findObject(By.desc(desc)), WAIT_MS)
      ?: failed(device, "no field \"$desc\"")
    target.text = words
    instrumentation.runOnMainSync {
      val edit = field(desc)
      edit.setSelection(edit.length() - 1)
      edit.setSelection(edit.length())
    }
    holds(device, "the keyboard did not take the last word up, unfinished") { composing(desc) }
  }

  /** Whether the keyboard holds an unfinished word in the field read as `desc`. */
  private fun composing(desc: String): Boolean {
    var start = -1
    instrumentation.runOnMainSync {
      start = android.view.inputmethod.BaseInputConnection.getComposingSpanStart(field(desc).text)
    }
    return start >= 0
  }

  /** The words in the field read as `desc`, exactly: no hint. */
  private fun wordsIn(desc: String): String {
    var words = ""
    instrumentation.runOnMainSync { words = field(desc).text.toString() }
    return words
  }

  /** The field read as `desc` and shown, in any of the app's windows: the sheet is one of its own. */
  private fun field(desc: String): EditText =
    WindowInspector.getGlobalWindowViews().asSequence().flatMap { within(it) }
      .filterIsInstance<EditText>()
      .firstOrNull { it.contentDescription?.toString() == desc && it.isShown }
      ?: throw AssertionError("no field \"$desc\"")

  private fun within(view: View): Sequence<View> = sequence {
    yield(view)
    if (view is ViewGroup) for (i in 0 until view.childCount) yieldAll(within(view.getChildAt(i)))
  }

  /** Whether the keyboard is up, as the input method service says. */
  private fun keyboardUp(): Boolean {
    val fd = instrumentation.uiAutomation.executeShellCommand("dumpsys input_method")
    val text = ParcelFileDescriptor.AutoCloseInputStream(fd).use { it.readBytes().toString(Charsets.UTF_8) }
    return text.contains("mInputShown=true")
  }

  /** A task an agent changed, under Today's Changes: its card opens with what the agent wrote. */
  @Test
  fun opensChange() {
    val device = launch()
    shown(device, "Changes")
    shown(device, "Changed by an agent").click()
    expand(device)
    shown(device, "Fixture: an agent looked into it.")
    picture(device, "change-card.png")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Close")), WAIT_MS)) throw AssertionError("the card stayed open")
    shown(device, "Changes")
  }

  /** Words typed into the capture and not sent; the end of the test ends the app's process. */
  @Test
  fun typesDraft() {
    val device = launch()
    shown(device, "Connected")
    val plus = device.wait(Until.findObject(By.desc("New task")), WAIT_MS)
      ?: throw AssertionError("no plus")
    plus.click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: throw AssertionError("no capture field")
    field.click()
    field.text = "Pick up the parcel"
  }

  /** Started again after its process ended, the app shows the words in the field, and Add sends them. */
  @Test
  fun findsDraft() {
    val device = launch()
    val field = device.wait(Until.findObject(By.text("Pick up the parcel")), WAIT_MS)
      ?: throw AssertionError("the words typed before the app ended are gone")
    shown(device, "Connected")
    shown(device, "Add").click()
    shown(device, "Added to Inbox")
  }

  /**
   * The bar and Browse: the Inbox lists the capture, Browse the views and the project tree, a
   * project its tasks; Back goes up the tree, then to Browse, then to Today.
   */
  @Test
  fun browses() {
    val device = launch()
    shown(device, "Connected")
    place(device, "Inbox").click()
    shown(device, "Buy milk")
    picture(device, "inbox.png")
    place(device, "Browse").click()
    shown(device, "Open")
    shown(device, "Garden")
    picture(device, "browse.png")
    shown(device, "Roses").click()
    shown(device, "Prune the roses")
    picture(device, "project.png")
    device.pressBack()
    // Garden's list: Roses heads its tasks.
    shown(device, "Prune the roses")
    if (device.hasObject(By.text("Open"))) throw AssertionError("Back left the project for Browse")
    device.pressBack()
    shown(device, "Open")
    device.pressBack()
    shown(device, "Focus")
  }

  /**
   * Search, opened from Today: it says what it searches when it finds nothing, finds a task and a
   * project as the words are typed, Back closes the keyboard and keeps the results, a result opens
   * the task's card, and Back returns to the results with the words, then to Today.
   */
  @Test
  fun searches() {
    val device = launch()
    shown(device, "Connected")
    place(device, "Search").click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: throw AssertionError("no search field")
    field.text = "parsnips"
    // Found nowhere, on the phone or on the computer.
    shown(device, "Nothing found.")
    picture(device, "search-none.png")
    field.text = "roses"
    shown(device, "Tasks")
    shown(device, "Roses")
    // The bar and the plus make room for the keyboard.
    if (!device.wait(Until.gone(By.desc("Browse")), WAIT_MS)) throw AssertionError("the bar stayed up with the keyboard")
    picture(device, "search.png")
    // Back closes the keyboard first: the results and the words stay, and the bar comes back.
    device.pressBack()
    place(device, "Browse")
    shown(device, "roses")
    shown(device, "Prune the roses").click()
    shown(device, "Close")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Close")), WAIT_MS)) throw AssertionError("the card stayed open")
    shown(device, "roses")
    shown(device, "Prune the roses")
    device.pressBack()
    shown(device, "Focus")
    if (device.hasObject(By.text("roses"))) throw AssertionError("the words outlived Search")
  }

  /**
   * What only the computer found stands under the phone's own: a finished task, a dropped one, and
   * an open one by a word in its description, with where it matched. The finished one opens
   * read-only, done, its status Checked off; the dropped one's says Dropped. Moved to the Trash on
   * the computer, the finished one leaves the results at once, and restored, it comes back.
   */
  @Test
  fun searchesAll() {
    unmark("found-shown")
    unmark("found-gone")
    val device = launch()
    shown(device, "Connected")
    place(device, "Search").click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: failed(device, "no search field")
    field.text = "lantern"
    shown(device, "On the computer")
    shown(device, "Fixture open task with a word inside")
    device.wait(Until.findObject(By.textContains("brass lantern")), WAIT_MS)
      ?: failed(device, "no line of where it matched")
    picture(device, "search-all.png")
    shown(device, "Fixture lantern finished").click()
    shown(device, "Close")
    device.wait(Until.findObject(By.desc("Done: Fixture lantern finished").checked(true)), WAIT_MS)
      ?: failed(device, "the finished task's card does not show it done")
    if (device.hasObject(By.desc("Write a note"))) failed(device, "a finished task found on the computer takes a note")
    device.wait(Until.findObject(inCard(By.text("Checked off"))), WAIT_MS)
      ?: failed(device, "the finished task's status does not say Checked off")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Close")), WAIT_MS)) failed(device, "the card stayed open")
    tap(device, By.text("Fixture lantern dropped"))
    device.wait(Until.findObject(inCard(By.text("Dropped"))), WAIT_MS)
      ?: failed(device, "the dropped task's status does not say Dropped")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Close")), WAIT_MS)) failed(device, "the dropped task's card stayed open")
    // The harness moves it to the Trash once this is marked, and restores it once it is gone.
    shown(device, "Fixture lantern finished")
    mark("found-shown")
    if (!device.wait(Until.gone(By.text("Fixture lantern finished")), WAIT_MS)) {
      failed(device, "a task moved to the Trash on the computer stayed in the results")
    }
    shown(device, "Fixture open task with a word inside")
    picture(device, "search-trashed.png")
    mark("found-gone")
    shown(device, "Fixture lantern finished")
  }

  /**
   * A subtask's own subtask, three cards deep in one sheet: each card's path names the task it is
   * part of, and Back goes one card at a time, then closes the sheet. Checked off on its card, its
   * status says so at once, and Undo takes it back. Found by Search, a subtask's card opens its task
   * from that name, and Back returns to the subtask. Checked off there and its task opened from its
   * name before Undo is over, the subtask's card leaves alone: the task stays, and Back closes.
   */
  @Test
  fun subtaskTrail() {
    val device = launch()
    shown(device, "Connected")
    place(device, "Search").click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: failed(device, "no search field")
    field.text = "move house"
    tap(device, By.text(HOUSE))
    expand(device)
    (device.wait(Until.findObject(inSteps(By.text(KITCHEN))), WAIT_MS) ?: failed(device, "no subtask to open")).click()
    (device.wait(Until.findObject(inSteps(By.text(PLATES))), WAIT_MS) ?: failed(device, "no subtask of the subtask to open")).click()
    holds(device, "the subtask's subtask did not open over its task", frontIs(PLATES))
    // Its path names its task, the subtask it was opened from.
    device.wait(Until.findObject(inCard(By.text(KITCHEN))), WAIT_MS) ?: failed(device, "the card does not name its task")
    picture(device, "subtask-trail.png")

    // Checked off on its card: the status says so at once, and Undo takes it back.
    val status = listOf("Open", "New").firstOrNull { device.hasObject(inCard(By.text(it))) }
      ?: failed(device, "the card shows no status")
    (device.wait(Until.findObject(inCard(By.desc("Done: $PLATES"))), WAIT_MS) ?: failed(device, "no check on the card")).click()
    device.wait(Until.findObject(inCard(By.text("Checked off"))), WAIT_MS)
      ?: failed(device, "the status did not say Checked off at the check-off")
    if (device.hasObject(inCard(By.text(status)))) failed(device, "the status still says $status")
    picture(device, "card-checked.png")
    (device.wait(Until.findObject(inCard(By.text("Undo"))), WAIT_MS) ?: failed(device, "no Undo on the card")).click()
    device.wait(Until.findObject(inCard(By.text(status))), WAIT_MS)
      ?: failed(device, "the status did not go back to $status at Undo")
    if (device.hasObject(inCard(By.text("Checked off")))) failed(device, "the status still says Checked off after Undo")

    // Back, one card at a time.
    device.pressBack()
    holds(device, "Back from the subtask's subtask did not return to the subtask", frontIs(KITCHEN))
    device.wait(Until.findObject(inCard(By.text(HOUSE))), WAIT_MS) ?: failed(device, "the subtask's card does not name its task")
    picture(device, "trail-back.png")
    device.pressBack()
    holds(device, "the next Back did not return to the task", frontIs(HOUSE))
    device.pressBack()
    holds(device, "Back at the first card did not close the sheet") { bar(device) == -1 }
    shown(device, "move house")

    // Found by Search, a subtask's card names its task, which opens over it; Back takes it off.
    field.text = "plates"
    tap(device, By.text(PLATES))
    holds(device, "the found subtask did not open", frontIs(PLATES))
    (device.wait(Until.findObject(inCard(By.text(KITCHEN))), WAIT_MS) ?: failed(device, "the found subtask does not name its task")).click()
    holds(device, "the name did not open the task", frontIs(KITCHEN))
    device.pressBack()
    holds(device, "Back from the task did not return to the subtask", frontIs(PLATES))
    (device.wait(Until.findObject(inCard(By.desc("Done: $PLATES"))), WAIT_MS) ?: failed(device, "no check on the found subtask")).click()
    device.wait(Until.findObject(inCard(By.text("Undo"))), WAIT_MS) ?: failed(device, "no Undo on the card")
    (device.wait(Until.findObject(inCard(By.text(KITCHEN))), WAIT_MS) ?: failed(device, "the checked-off subtask does not name its task")).click()
    holds(device, "the name did not open the task during Undo", frontIs(KITCHEN))
    holds(device, "Undo did not end") { !device.hasObject(By.text("Undo")) }
    if (bar(device) == -1) failed(device, "the sheet closed when the subtask under the task left")
    holds(device, "the task did not stay in front when the subtask under it left", frontIs(KITCHEN))
    device.pressBack()
    holds(device, "Back from the task did not close the sheet") { bar(device) == -1 }
    shown(device, "plates")
  }

  /**
   * Whether the card in front is `title`'s, of the three in the trail: each one's Subtasks list the
   * next, and a card under the front one is not on the screen.
   */
  private fun frontIs(title: String): () -> Boolean = {
    val trail = listOf(HOUSE, KITCHEN, PLATES)
    val next = trail.getOrNull(trail.indexOf(title) + 1)
    val device = UiDevice.getInstance(instrumentation)
    device.hasObject(inCard(By.desc("Done: $title"))) &&
      trail.all { it == next || !device.hasObject(inSteps(By.text(it))) } &&
      (next == null || device.hasObject(inSteps(By.text(next))))
  }

  /**
   * Taps what `selector` finds, found again when the list drew it anew in between, as Search's
   * results are when the computer's answer arrives.
   */
  private fun tap(device: UiDevice, selector: androidx.test.uiautomator.BySelector) {
    repeat(3) {
      val target = device.wait(Until.findObject(selector), WAIT_MS) ?: failed(device, "nothing to tap")
      try {
        target.click()
        return
      } catch (stale: androidx.test.uiautomator.StaleObjectException) {
        device.waitForIdle()
      }
    }
    failed(device, "what was to be tapped kept being drawn anew")
  }

  /** A file the harness waits for, to act on the computer at that moment. */
  private fun mark(name: String) {
    instrumentation.targetContext.getExternalFilesDir(null)?.let { java.io.File(it, name).writeText("") }
  }

  private fun unmark(name: String) {
    instrumentation.targetContext.getExternalFilesDir(null)?.let { java.io.File(it, name).delete() }
  }

  /** With the computer away, Search finds what the phone holds and says what waits for the computer. */
  @Test
  fun searchesAway() {
    val device = launch()
    device.wait(Until.findObject(By.textStartsWith("Can't reach the computer.")), WAIT_MS)
      ?: failed(device, "the app did not say the computer is away")
    place(device, "Search").click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: failed(device, "no search field")
    field.text = "lantern"
    shown(device, "Nothing found among the open tasks and projects on this phone.")
    shown(device, "Finished tasks and words inside tasks are searched when the computer can be reached.")
    picture(device, "search-away.png")
  }

  private fun checkOff(title: String, device: UiDevice = launch()) {
    shown(device, title)
    val box = device.wait(Until.findObject(By.desc("Done: $title")), WAIT_MS)
      ?: throw AssertionError("no box for \"$title\"")
    box.click()
    shown(device, "Undo")
    picture(device, "checked.png")
    // The hold ends and the row goes: time enough for the link to send it while it is up.
    if (!device.wait(Until.gone(By.text("Undo")), WAIT_MS)) throw AssertionError("Undo stayed")
  }

  /** The app started as a person starts it, in a fresh task. */
  private fun launch(): UiDevice {
    val context = instrumentation.targetContext
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: throw AssertionError("the app has no launcher activity")
    context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
    return UiDevice.getInstance(instrumentation)
  }

  /** For the pull request's pictures; the harness pulls them. */
  private fun picture(device: UiDevice, name: String) {
    instrumentation.targetContext.getExternalFilesDir(null)?.let { device.takeScreenshot(java.io.File(it, name)) }
  }

  /** A place in the bar, by the word it is read with. */
  private fun place(device: UiDevice, name: String): UiObject2 =
    device.wait(Until.findObject(By.desc(name)), WAIT_MS) ?: throw AssertionError("no place \"$name\" in the bar")

  /**
   * The top of the sheet's bar, by its one button: the card's Close or a page's Back, the only one
   * on the screen. -1 while it is not shown.
   */
  private fun bar(device: UiDevice, button: String = "Close"): Int =
    device.findObject(By.text(button))?.visibleBounds?.top ?: -1

  /** Drags from the top of the sheet's bar, above its button and inside the sheet, to `y`, as a finger does. */
  private fun drag(device: UiDevice, y: Int, button: String = "Close") {
    val density = instrumentation.targetContext.resources.displayMetrics.density
    val middle = device.displayWidth / 2
    device.swipe(middle, bar(device, button) - (8 * density).toInt(), middle, y, 40)
  }

  /** Drags the sheet up to the whole screen, as a person does to read the rest of a card. */
  private fun expand(device: UiDevice) {
    shown(device, "Close")
    drag(device, device.displayHeight / 20)
    holds(device, "a drag up did not fill the screen") { bar(device) in 0 until device.displayHeight / 6 }
  }

  /** Scrolls a full sheet's card on, as a finger moves it, to what lies below its first screen. */
  private fun readOn(device: UiDevice) {
    val middle = device.displayWidth / 2
    device.swipe(middle, device.displayHeight * 8 / 10, middle, device.displayHeight * 3 / 10, 40)
  }

  /** Waits for what the screen shows to make `check` true, looking again once the app is idle. */
  private fun holds(device: UiDevice, what: String, check: () -> Boolean) {
    val deadline = System.currentTimeMillis() + WAIT_MS
    while (!check()) {
      if (System.currentTimeMillis() > deadline) failed(device, what)
      device.waitForIdle()
      android.os.SystemClock.sleep(100)
    }
  }

  private fun shown(device: UiDevice, text: String): UiObject2 =
    device.wait(Until.findObject(By.text(text)), WAIT_MS) ?: failed(device, "\"$text\" is not on the screen")

  /** Fails with the screen as it was: a picture and its views, which the harness pulls. */
  private fun failed(device: UiDevice, what: String): Nothing {
    picture(device, "failed.png")
    instrumentation.targetContext.getExternalFilesDir(null)?.let {
      device.dumpWindowHierarchy(java.io.File(it, "failed.xml"))
    }
    throw AssertionError(what)
  }

  companion object {
    const val PAIRING_FILE = "/data/local/tmp/ttasks-pairing.txt"
    const val WAIT_MS = 60_000L

    /** The head of a question that waits for the person, at the top of its card. */
    const val ASKS = "Question from An agent"

    /** A task, its subtask and the subtask's own, as the harness adds them. */
    const val HOUSE = "Fixture move house"
    const val KITCHEN = "Fixture pack the kitchen"
    const val PLATES = "Fixture wrap the plates"
  }
}
