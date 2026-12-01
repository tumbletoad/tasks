package com.tumbletoad.ttasks

import android.content.Intent
import android.os.ParcelFileDescriptor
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
    shown(device, "Cancel")
    // The scanner listens from its first frame on: hand the code in until the name screen shows.
    val name = (1..20).firstNotNullOfOrNull {
      Scans.read(text)
      device.wait(Until.findObject(By.clazz("android.widget.EditText")), 1_000L)
    } ?: throw AssertionError("no field for the phone's name")
    name.text = "Emulator"
    picture(device, "name.png")
    shown(device, "Pair").click()
    shown(device, "Connected")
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

  /** A capture: the plus, a title and Enter. The task goes to the computer, which puts it in the Inbox. */
  @Test
  fun captures() {
    val device = launch()
    shown(device, "Connected")
    val plus = device.wait(Until.findObject(By.desc("New task")), WAIT_MS)
      ?: throw AssertionError("no plus")
    plus.click()
    val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), WAIT_MS)
      ?: throw AssertionError("no capture field")
    // Enter goes to the view with the focus, as a person's tap gives it.
    field.click()
    field.text = "Buy milk"
    device.pressEnter()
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
    shown(device, "First note on the card")
    marker?.writeText("")
    shown(device, "A note while the card is open")
    picture(device, "card.png")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Back")), WAIT_MS)) throw AssertionError("the card stayed open")
    shown(device, "Read the card")
    shown(device, "Focus")
  }

  /** A task an agent changed, under Today's Changes: its card opens with what the agent wrote. */
  @Test
  fun opensChange() {
    val device = launch()
    shown(device, "Changes")
    shown(device, "Changed by an agent").click()
    shown(device, "Fixture: an agent looked into it.")
    picture(device, "change-card.png")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Back")), WAIT_MS)) throw AssertionError("the card stayed open")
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

  /** Started again after its process ended, the app shows the words in the field, and Enter sends them. */
  @Test
  fun findsDraft() {
    val device = launch()
    val field = device.wait(Until.findObject(By.text("Pick up the parcel")), WAIT_MS)
      ?: throw AssertionError("the words typed before the app ended are gone")
    shown(device, "Connected")
    field.click()
    device.pressEnter()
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
    shown(device, "Nothing found among the open tasks and projects on this phone.")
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
    shown(device, "Back")
    device.pressBack()
    if (!device.wait(Until.gone(By.text("Back")), WAIT_MS)) throw AssertionError("the card stayed open")
    shown(device, "roses")
    shown(device, "Prune the roses")
    device.pressBack()
    shown(device, "Focus")
    if (device.hasObject(By.text("roses"))) throw AssertionError("the words outlived Search")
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

  private fun shown(device: UiDevice, text: String): UiObject2 =
    device.wait(Until.findObject(By.text(text)), WAIT_MS) ?: throw AssertionError("\"$text\" is not on the screen")

  companion object {
    const val PAIRING_FILE = "/data/local/tmp/ttasks-pairing.txt"
    const val WAIT_MS = 60_000L
  }
}
