/**
 * The public myGroNext privacy policy (owner 26-11-2026, Rulings 442 and 444), shown at
 * https://my.gronext.in/privacy. Plain and short on purpose (owner 26-11-2026: "more simple",
 * like Amazon's): readable on a phone in about 3 minutes, everyday words, no security internals.
 * Every statement still comes from the data inventory of 26-11-2026
 * (reports/2026-11-26-mygronext-data-inventory.md): change the code, change this text.
 * Wording: "Business Partner" (defined once in the intro); the word "firm" appears only in
 * that definition. `[[...]]` marks what only the owner can fill in; they show highlighted.
 * Inline marks: `**bold**`, `[[placeholder]]`, `[text](href)`.
 */
export type PolicyBlock =
  string | { list: string[] } | { caption: string; head: string[]; rows: string[][] };

export interface PolicySection {
  id: string;
  title: string;
  blocks: PolicyBlock[];
}

const COMPANY = 'GroNext Future Private Limited';
const GRIEVANCE_EMAIL = '[[Grievance Officer e-mail]]';

/** The one place the policy names legal forms of business (owner 26-11-2026). */
export const BUSINESS_PARTNER_DEFINITION =
  '**Business Partner:** the dealer business (company, firm or proprietorship) that GroNext supplies and that holds a myGroNext account.';

export const POLICY = {
  pageTitle: 'Privacy Policy | myGroNext',
  title: 'myGroNext Privacy Policy',
  effective: '26 November 2026',
  company: COMPANY,
  /** The "In short" box at the top: five lines. */
  summary: [
    'We collect only what we need to run your account, take your orders and keep you safe.',
    'We never sell your data. No advertising, and no outside tracking or analytics.',
    'We do not use GPS. We note only the approximate city of your connection, to help keep your account safe.',
    'Your data is kept on GroNext’s own servers in India.',
    'You can ask to see, correct or delete your data at any time.',
  ],
  intro: [
    `myGroNext is the ordering and account app that ${COMPANY} ("GroNext", "we") runs for its Business Partners, on the web at **my.gronext.in** and as an app for Android and iPhone. This policy explains what we collect, why, and your choices.`,
    BUSINESS_PARTNER_DEFINITION,
  ] as PolicyBlock[],
  sections: [
    {
      id: 'who-we-are',
      title: 'Who we are',
      blocks: [
        `myGroNext is run by **${COMPANY}**. Registered office: [[registered office address]]. CIN: [[CIN]].`,
        'Only GroNext creates logins, for the owner and staff of a Business Partner. Nobody can sign up on their own. myGroNext is for people aged 18 or over.',
      ],
    },
    {
      id: 'what-we-collect',
      title: 'What we collect',
      blocks: [
        {
          list: [
            '**Account and contact details:** your name, mobile number, e-mail (if given) and your role in your business. These come from GroNext’s records.',
            '**Business details:** your Business Partner’s name, customer code, GST number and addresses; the orders you place (with your remarks and, for a pickup, who collects it); invoices, credit notes, returns, payments, outstanding and deliveries; and problems you report, with any photos you choose to attach.',
            '**How you use the app:** your searches, the pages you open, your cart, wish list and message settings, which prices your business viewed each day, and screenshots taken of protected screens.',
            '**Device and login details:** your device and browser (for example “Chrome on Windows”), app version, login times, trusted devices, the login codes we send you, and your IP address. We use your IP address to protect your account and stop misuse, and to note the approximate city of your connection (as our network provider Cloudflare reports it). That city is shown in your login alerts, so you can spot a sign-in that is not you, and kept with a trusted device for up to 90 days.',
          ],
        },
        '**We do not collect** your GPS location, contacts, messages or the files on your phone (other than photos you choose to attach), and never ask for Aadhaar, PAN, card or bank details. The website uses only the cookies it needs to sign you in.',
      ],
    },
    {
      id: 'why',
      title: 'Why we use it',
      blocks: [
        {
          list: [
            'to sign you in and keep your account safe, including login alerts to you and your Business Partner’s Owner',
            'to show your account: products, prices, outstanding, invoices and deliveries',
            'to take your orders and pass them to GroNext for approval, billing and delivery',
            'to answer your problems and requests',
            'to send login codes and alerts, and, if you choose, order and account updates on WhatsApp or e-mail',
            'to improve our service, for example what people search for and do not find',
            'to follow the law, such as tax and accounting rules',
          ],
        },
        'When you first sign in, we ask you to agree to a short notice. Recording app use is part of the service and cannot be turned off. To withdraw your consent, ask us to close your login.',
      ],
    },
    {
      id: 'sharing',
      title: 'Who we share it with',
      blocks: [
        {
          list: [
            '**GroNext staff** who serve your account, each seeing only what their work needs.',
            '**People at your Business Partner** who have a login, as their role allows.',
            '**GroNext’s own sales and accounting systems**, which receive your orders and requests.',
            '**Hosting and cloud services** that run and connect myGroNext and deliver app updates.',
            '**Messaging services** that deliver our WhatsApp messages and e-mails.',
            '**Authorities**, when the law requires it.',
          ],
        },
        'Some of these services may work outside India, as Indian law allows. **We never sell your data**, never use it for advertising, and no outside company tracks your use.',
      ],
    },
    {
      id: 'security',
      title: 'How we protect it',
      blocks: [
        'We protect your data with encryption and strict access controls; login codes and keys are never stored in readable form. On your phone, saved data is encrypted and deleted when you sign out. Please keep your phone locked and never share a login code. If a data breach happens, we will tell you and the authorities as the law requires.',
      ],
    },
    {
      id: 'retention',
      title: 'How long we keep it',
      blocks: [
        {
          caption: 'How long we keep your data',
          head: ['Data', 'How long'],
          rows: [
            ['Login codes', '24 hours'],
            ['Trusted devices', '90 days after last use'],
            ['Usage records', '24 months'],
            ['Orders', '3 years after the order is sent'],
            ['Problems you report', '2 years after they are resolved'],
            [
              'Your name, mobile, e-mail and role',
              'While you have a login, then [[period after access ends]]',
            ],
            [
              'Invoices, payments and outstanding',
              'While your business uses myGroNext; GroNext keeps its accounts as long as the law requires',
            ],
            ['Audit log', '[[audit log period]]'],
            ['Backups', '30 days on our server; [[off-site backup period]] off-site'],
          ],
        },
      ],
    },
    {
      id: 'your-rights',
      title: 'Your rights and deleting your account',
      blocks: [
        'You can ask to see, correct or delete the data we hold about you (except records the law makes us keep, such as invoices). You can also name someone to act for you.',
        `**To delete your account:** in myGroNext open **You → Report a problem → Privacy request** and write “Please close my login and delete my data”, or e-mail ${GRIEVANCE_EMAIL} from your registered e-mail. We sign you out everywhere and delete your personal data, except what the law makes us keep. Your Business Partner’s Owner can also ask GroNext to remove any login.`,
        'We answer every request within 30 days.',
      ],
    },
    {
      id: 'contact',
      title: 'Grievance Officer',
      blocks: [
        {
          list: [
            'Name: [[Grievance Officer name]]',
            `E-mail: ${GRIEVANCE_EMAIL}`,
            'Phone: [[phone number, working days and hours]]',
            `Post: Grievance Officer, ${COMPANY}, [[registered office address]]`,
          ],
        },
        'If you are not satisfied with our answer, you can complain to the Data Protection Board of India. For orders, prices or your account, call your GroNext salesperson.',
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        'If we change this policy, we update the date at the top. If a change matters, myGroNext asks you to agree again.',
      ],
    },
  ] as PolicySection[],
};
