# Buddy Planner

A calendar web app you talk to. It runs on your own computer and needs only Python 3.9+ and Google Chrome.

## Start

Double-click `start.command`, or run `python3 server.py` and open <http://localhost:8765>.
Then choose **Create account**.
After updating the app, restart the server to pick up server-side changes.

## Render and iPhone status

**Not ready for public deployment.** The server remains limited to localhost. Preparatory
hosted-mode changes include an invitation code, fixed HTTPS origin, secure cookies and
SQLite-backed request limits, but `PLANNER_PUBLIC_MODE=1` deliberately prevents server startup.
Persistent-disk validation and a single-writer lock have been implemented in isolation but
are not wired into startup. Trusted proxy handling, production-grade request handling,
independent security review and live deployment verification are still required.
Do not bind the existing server publicly or deploy it yet.

The `ios/BuddyPlanner.xcodeproj` project is an experimental **partial** native app: it has
source for sign-in and registration, an event list, adding all-day events, editing titles and
dates, deleting events and asking learning questions, but is not built or tested on iOS.
Changing event times, repeats or reminders, games, Quran, microphone and other planner features
are not implemented. Its networking library has only been checked against mocked
responses on macOS; session cookies, redirects and live server behavior remain unverified.
Full Xcode and an iOS SDK/simulator are needed to build and test it. Change the placeholder
bundle ID and set a signing team in Xcode; App Store distribution requires an Apple Developer
Program account, a complete app and Apple's approval.

Preparatory configuration for a future deployment:

- `PLANNER_DATA` can point at a new persistent data directory; it will start empty and does
  not migrate this Mac's accounts or events. Keep it separate from the local data directory.
  `PLANNER_DISK_ROOT` identifies the persistent mount for the planned hosted mode; its mount
  detection needs verification on Render. Configure and verify backups. Browser-local game
  progress and preferences do not sync.
- `PLANNER_TIMEZONE` sets an IANA timezone such as `America/New_York` for reminders and
  Copilot's planner context. Without it, the computer's timezone is used. Invalid values
  fail startup. Event times currently use one server timezone for all users.
- `PLANNER_GMAIL_ADDRESS` and `PLANNER_GMAIL_APP_PASSWORD` can provide email settings via
  the host's secret settings, instead of a file. Reminders require a continuously running
  single instance and SMTP access on port 465. Test delivery and timezone after deployment;
  outages can delay or miss reminders. Do not run two reminder workers for the same database.
- `PLANNER_COPILOT_GITHUB_TOKEN` explicitly supplies a supported Copilot CLI token to the
  subprocess; ordinary `GH_TOKEN` and `GITHUB_TOKEN` are still not forwarded. A future host
  must install Copilot CLI, use a GitHub account with Copilot access, protect its token,
  verify the integration and its usage terms, and limit usage. All app users share its quota.

Render's [pricing](https://render.com/pricing) lists paid web services from $7/month and
persistent disks at $0.25/GB/month, plus any other usage. Its free service sleeps, does not
support persistent disks, and blocks SMTP port 465. A Render account and billing approval are
needed. Use a new empty disk, not a copy of the Mac's data. Do not place secrets in source
control. HTTPS and device microphone permissions will be needed for voice; speech recognition
support varies by browser and device.

## GitHub Copilot

If the [Copilot command-line tool](https://docs.github.com/copilot/how-tos/copilot-cli) is installed,
Buddy uses it to understand what you say or type and to read pictures. Sign in once with
`copilot login`. Chrome still turns your speech into text; Copilot does not hear the recording.

Every planner account uses the Copilot sign-in and allowance of the person running the computer.
Copilot's tools are switched off for these requests, so it can't read files or run commands. If it
can't answer, the built-in rules are used instead. Set `COPILOT_MODEL` in `config.env` to change model.

## Set up reminder emails

1. Turn on 2-Step Verification in your Google account.
2. Create an app password at <https://myaccount.google.com/apppasswords>.
3. Copy `config.example.env` to `config.env` and fill in both lines:
   `cp config.example.env config.env && chmod 600 config.env && open -e config.env`
4. In the app, open **Email reminders**, enter the address to notify, and choose **Save and send test**.

Reminders are only sent while the planner is running and the computer is awake. A missed reminder is
sent the next time the planner runs, as long as the event hasn't started. All-day events count as 9:00 AM.

The **Talk** page is for adding things by voice, typing or picture, and shows what's coming up.
The **Calendar** page has the month, week and day views.
The **Learn** page uses the signed-in Copilot CLI to explain homework and course topics,
give hints, and answer follow-up questions. It is unavailable without Copilot; errors are
shown on the page rather than replaced with a rule-based answer. Check answers with a teacher
or course materials. Answers support Markdown formatting; only HTTP and HTTPS links are clickable.
The **Games** page has Memory Garden, Platform Adventure, Car Dodge, Star Hunt and
Tic-tac-toe. The platform and car games use the arrow keys (Space to jump) or on-screen
buttons; press Start first. Platform Adventure has six characters and 300 selectable,
generated levels with changing platforms, stars, obstacles and goal positions; collect all the
stars and touch the flag to start the next level automatically.
Jump over red blocks: touching one restarts the current level and restores its stars. Finishing
level 300 completes the adventure.
A slower spike wave starts offscreen to the left and restarts the level on contact. It keeps moving
while the game runs; once it appears while the character is still or moving slowly, it stays
visible until the level restarts. Pause freezes the wave.
You can select any level; the selected level and character are remembered on this browser
for each planner account. Car Dodge continues until a barricade collision ends the run and
shows the number dodged. Star Hunt is endless. Action games pause when you leave the
Games page or switch games.
The **Quran** page loads all 114 surahs and AlQuran Cloud's audio-edition catalog, including
reciters and translations. Some editions play whole surahs rather than individual verses; practice
still uses the selected verse. The catalog and individual recordings may be unavailable, and the
catalog is not a list of all reciters worldwide. Verse text and audio require internet access and
come from AlQuran Cloud and Islamic Network. Select a sound or turn it off, then press **Start
reciting** and **Finish** to compare the words the browser recognized with the selected verse.
Use the compact reciter picker to search the audio catalog.
Possible differing words are shown without vowel marks.
This is only an approximate text comparison: speech recognition can mishear Arabic and cannot
assess pronunciation or tajweed. A knowledgeable teacher can help with corrections.

## Things you can say

- "I have a doctor's appointment on Monday at 3pm"
- "Study time tomorrow from 5 to 7pm"
- "Quran time every Monday and Wednesday at 6am"
- "Dentist January 12 at 10am, remind me 1 day before"
- "Study every day at 8pm for 2 hours"

Voice needs a real microphone. A Mac mini has none built in, so connect AirPods, a headset or a USB mic
and select it in System Settings → Sound → Input.

Press **Speak**, or turn on **Hands-free** and start with "Hey Buddy". By default Buddy waits until you
press **Done** or say "that's it", so you can pause as long as you like while thinking (after a very long
silence, 30 seconds, or 10 hands-free, it adds what it heard). Under **Add my event** you can choose a
5 or 10 second pause instead. Hands-free is remembered and only works while the page is open. A time from 1 to 6 without "am" or "pm" is read as afternoon; 7 to 11 as morning.

One-time events get an email 2 days before by default. Repeating events get none unless you ask.
Click any day to add an event, or any event to change or delete it.
The 🎨 circles change the background; the Talk and Calendar pages can each have their own.
The Learn, Games and Quran pages have their own backgrounds too. Hands-free planner listening pauses
when leaving Talk and resumes on return if enabled. Quran practice stops when leaving its page.

## Limits

- Without Copilot, understanding is rule-based, so keep sentences simple and in English.
- Pictures work best with clear printed text with one event and its date per line. Handwriting and
  timetable grids usually fail. Always check the results before adding.
- Deleting or editing a repeating event changes every repeat. Multi-day events aren't supported.

## Privacy

Accounts and events are stored in `data/planner.db` on this computer; passwords are hashed, but the
database itself is not encrypted. With Copilot installed, the words you say or type and your pictures
are sent to GitHub; in Hands-free, only speech addressed to Buddy. Without it they stay on this
computer. Voice input uses Chrome's speech recognition, which sends audio to Google, including everything heard while
Hands-free is on. Quran practice also uses the browser's speech service when started; audio may be
sent to that service (Google in Chrome), and Buddy Planner does not save the recording. Selecting
a Quran verse sends the selected surah, verse and reciter to AlQuran Cloud; playing audio connects
to Islamic Network. On the Learn page, each question and up to four previous question-and-answer
pairs are sent to GitHub Copilot when you ask. Don't include private or personal information.
The conversation stays in the browser until you clear it, sign out, or refresh; it isn't stored
in the planner database. Reminder emails go through Gmail.

The server only accepts connections from this computer, so it can't be opened from your phone.

## Tests

`python3 -m unittest discover tests`

## Bundled libraries (`static/vendor`, `static/npm`)

FullCalendar (MIT), chrono-node (MIT), Day.js (MIT), Tesseract.js and its English data (Apache-2.0),
Marked 18.4.4 (MIT), and DOMPurify 3.5.2 (MPL-2.0 or Apache-2.0).
