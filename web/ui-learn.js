// Learn owns its guide and local interactions. Schedule projection is read-only;
// opening this page never runs either schedule search or the study engine.
import { app, esc } from './app.js';
import { peekEdit } from './edit-state.js';
import { selectLearnSource } from './learn-state.js';
import { $, seg, details, shown, shownData } from './ui-common.js';

const DEVICES = [
  ['google', 'Google Calendar (במחשב, שם זה עובד)'],
  ['android', 'אנדרואיד'],
  ['iphone', 'אייפון (יומן של אפל)']
];
let device = 'google', wired = false;

function guideHtml() {
  return `<section class="me-card learn-guide" id="learnMoodle" aria-labelledby="learnMoodleTitle">
    <h3 id="learnMoodleTitle">מטלות מ-Moodle ביומן</h3>
    <p>כל מטלה שהמרצים פותחים ב-Moodle מופיעה לבד ביומן, כולל מטלות חדשות</p>
    <p class="hint">היומן לא יודע מה כבר הגשתם</p>
    <div class="dr-sec">
      <h4>1. להשיג את הכתובת ב-Moodle</h4>
      <ol class="learn-steps">
        <li>להיכנס ל-Moodle ולפתוח <strong>״לוח-שנה״</strong>.</li>
        <li>ללחוץ על <strong>״ניהול לוחות שנה (חיצוניים)״</strong>.</li>
        <li>ללחוץ על <strong>״יצוא לוח שנה״</strong>.</li>
        <li>ב<strong>״אירועים ליצוא״</strong> לבחור <strong>״כל האירועים״</strong>.</li>
        <li>ב<strong>״מסגרת זמן״</strong> לבחור <strong>״60 הימים שעברו ו-60 הבאים״</strong>.
          <span class="hint">בחירה ב״חודש נוכחי״ משאירה בחוץ את המטלות של החודש הבא.</span></li>
        <li>ללחוץ על <strong>״השג את כתובת ה-URL של לוח השנה״</strong>, ואז על <strong>״העתקת כתובת URL״</strong>.</li>
      </ol>
    </div>
    <p class="banner warn learn-warning">הכתובת אישית, כמו סיסמה. מי שמחזיק אותה רואה את כל לוח השנה שלכם ב-Moodle. לא לשלוח אותה לאף אחד, לא בקבוצות ולא בצילומי מסך, ולא להדביק אותה באתר הזה.</p>
    <div class="dr-sec">
      <h4>2. להוסיף ליומן</h4>
      ${seg('learn-device', 'באיזה יומן להוסיף?', DEVICES, device, 'data-learn-device', true)}
      <div class="learn-device-panel" id="learn-device-google" role="region" aria-labelledby="learn-device-choice-google">
        <p>במחשב, לפתוח את <bdi>calendar.google.com</bdi>. ליד <strong>״יומנים אחרים״</strong> ללחוץ על <strong>״+״</strong>,
          לבחור <strong>״מכתובת URL״</strong>, להדביק שם את הכתובת וללחוץ על <strong>״הוספת יומן״</strong>.</p>
        <p class="hint">אחרי ההוספה, היומן מופיע גם באפליקציה בטלפון כשמשתמשים באותו חשבון Google.</p>
      </div>
      <div class="learn-device-panel" id="learn-device-android" role="region" aria-labelledby="learn-device-choice-android">
        <p>להוסיף את היומן במחשב לפי ההוראות של Google Calendar. בטלפון, לפתוח את הגדרות אפליקציית היומן
          ולוודא שהסנכרון של היומן החדש מופעל ושהיומן מסומן להצגה.</p>
      </div>
      <div class="learn-device-panel" id="learn-device-iphone" role="region" aria-labelledby="learn-device-choice-iphone">
        <p><strong class="warn-text">לא אומת</strong> — המסלול במכשיר עדיין לא נבדק.</p>
        <p>לפתוח <strong>״הגדרות״</strong> ← <strong>״יומן״</strong> ← <strong>״חשבונות״</strong> ← <strong>״הוספת חשבון״</strong>
          ← <strong>״אחר״</strong> ← <strong>״הוספת לוח שנה מנוי״</strong>, ולהדביק שם את הכתובת.</p>
      </div>
    </div>
    <div class="dr-sec learn-faq">${details('learn-faq', 'שאלות ותקלות', `<dl>
      <dt>הוספתי ולא רואה מטלות</dt>
      <dd>היומן מתרענן כל כמה שעות, לא מיד. הזמן המדויק <strong>לא אומת</strong>. לבדוק שהיומן החדש מסומן כגלוי באפליקציה.</dd>
      <dt>מטלה חדשה לא מופיעה</dt>
      <dd>מטלות חדשות מגיעות ברענון הבא של היומן. הרענון אינו מיידי; הזמן המדויק <strong>לא אומת</strong>.</dd>
      <dt>הכתובת דלפה</dt>
      <dd>למחוק את היומן מ-Google Calendar ולפנות ל-HelpDesk של אפקה. מחיקת היומן אינה מבטלת את הכתובת שדלפה.
        אופן החלפת המפתח <strong>לא אומת</strong>.</dd>
      <dt>אפשר לסמן מה הגשתי?</dt>
      <dd>לא. זה יומן לקריאה בלבד, ואי אפשר לסמן בו הגשות. את מצב ההגשה בודקים ב-Moodle.</dd>
    </dl>`, true)}</div>
  </section>`;
}

function examsHtml() {
  const res = shown(), data = res ? shownData() : null;
  const source = selectLearnSource(app, peekEdit(), data ? [{ data, dataset: app.state, res }] : []);
  const body = source.kind === 'none'
    ? `<p>כדי לתכנן את תקופת המבחנים צריך קודם מערכת.</p>
      <div class="learn-exits">
        <a class="btn primary" href="#" data-act="mode" data-mode="build">מערכת חדשה</a>
        <a class="btn" href="#edit" data-act="mode" data-mode="edit">שיפור מערכת קיימת</a>
      </div>`
    // Decisions and planning controls are added in Task 6. A real source is never called a missing schedule.
    : `<p class="hint">${source.kind === 'registered' ? 'המבחנים מתוך: המערכת הרשומה.' : 'המבחנים מתוך: המערכת שעל המסך בבניית מערכת.'}</p>
      <ul class="learn-courses">${source.courses.map(c => `<li>${esc(c.name)}</li>`).join('')}</ul>`;
  return `<section class="me-card" id="learnExams" aria-labelledby="learnExamsTitle"><h3 id="learnExamsTitle">תקופת המבחנים</h3>${body}</section>`;
}

function selectDevice() {
  for (const input of $('learn').querySelectorAll('[data-learn-device]')) {
    input.dataset.learnDevice = input.value;
    input.id = `learn-device-choice-${input.value}`;
    input.setAttribute('aria-controls', `learn-device-${input.value}`);
    $(`learn-device-${input.value}`).hidden = input.value !== device;
  }
}

export function renderLearn() {
  const root = $('learn');
  if (!root) return;
  if (!wired) {
    wired = true;
    root.addEventListener('change', e => {
      if (!e.target.matches('[data-learn-device]') || !DEVICES.some(([key]) => key === e.target.value)) return;
      device = e.target.value;
      selectDevice(); // keep the live radio, keyboard focus and disclosure state
    });
  }
  // The guide is static. Refresh only the source card so open disclosures and focus survive.
  if (!$('learnMoodle')) root.innerHTML = `<h2 id="learnTitle" tabindex="-1">למידה</h2>
    <div class="learn-sections">${guideHtml()}${examsHtml()}</div>
    <p class="hint learn-materials">חומרי לימוד לפי קורס: בקרוב.</p>`;
  else $('learnExams').outerHTML = examsHtml();
  selectDevice();
}
