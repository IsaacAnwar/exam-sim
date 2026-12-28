# Exam simulator

Writes mock exams in your professor's style from your Moodle files, marks them, and drills what you got wrong. It runs on your own computer.

## Run it

```
npm start
```

Then open http://localhost:4317.

You need Node 20 or newer, Claude Code (installed and logged in) and `pdftotext` (`brew install poppler`).

## Add your courses

Open "Get files from Moodle" on the first page and log in. To use files you already have, make one folder per course and list the folder that holds them in `data/settings.json`:

```
{ "folders": ["/path/to/my/courses"] }
```

## Privacy

- The site only answers on your own computer. Don't put it on a public server: it has no login of its own.
- Course text, questions and your answers are sent to Anthropic through your own Claude Code login. Nothing else leaves your computer, apart from requests to your Moodle.
- Your Moodle password is sent once to your Moodle over https and never saved. The token Moodle returns is saved in `data/moodle.json`, which only your user account can read. Logging out deletes it.
- `data/` also holds course files that belong to your professors. Git ignores the folder, so keep it that way.

## Where things are

- `lib/materials.js` finds your courses and turns their files into text.
- `lib/moodle.js` logs in to Moodle and downloads course files.
- `lib/prompts.js` holds everything Claude is told.
- `lib/pipeline.js` studies the style, writes papers, checks them and marks them.
- `lib/notes.js` keeps the list of weak spots.
- `lib/checks.js` holds the checks done by code instead of AI.
- `public/` is the website.
- `data/` holds your papers, answers, file text and Moodle token. Git ignores it.

## Weak spots

Tap "I'm not sure" on any question while you answer. You can check one question at a time as you go, and a checked answer is locked and counts towards the final mark. After you hand in, Claude sorts everything you missed or doubted into small ideas, with what you mixed up and what is right. Drills are written from that list. An idea is fixed after two papers in a row where you get it right without doubting it, and it reopens if you slip again.

## How a paper is checked

1. Code throws out questions with duplicate options, a missing answer, or wording copied from a past exam.
2. A second Claude call solves the paper without seeing the answers. Any question where the two disagree is dropped.
3. Code looks for each question's quote in your slides and links the page.

The same model writes and solves, so a mistake it makes both times can still get through.

## Limits

- Only text is read. Pictures, charts and scanned pages are ignored.
- Moodle login works with a username and password, not single sign-on.
