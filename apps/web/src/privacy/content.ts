/**
 * The public myGroNext privacy policy (owner 26-11-2026, Rulings 442, 444 and 446), shown at
 * https://my.gronext.in/privacy. A full, numbered policy in the structure Indian e-commerce
 * policies use (Flipkart, Swiggy/Instamart, JioMart): scope, consent, what we collect, use,
 * cookies, choices, sharing, storage, security, retention, rights, deletion, children, third
 * parties, changes, Grievance Officer, governing law. Our own words, not theirs.
 * Every statement comes from the data inventory of 26-11-2026
 * (reports/2026-11-26-mygronext-data-inventory.md): change the code, change this text.
 * Wording: "Business Partner" (defined once in section 1); the word "firm" appears only in
 * that definition. `[[...]]` marks what only the owner can fill in; they show highlighted.
 * Inline marks: `**bold**`, `[[placeholder]]`, `[text](href)`.
 */
export type PolicyBlock =
  | string
  | { list: string[] }
  | { sub: string }
  | { caption: string; head: string[]; rows: string[][] };

export interface PolicySection {
  id: string;
  title: string;
  blocks: PolicyBlock[];
}

const COMPANY = 'GroNext Future Private Limited';
const CIN = 'U72200GJ2004PTC043759';
const ADDRESS =
  'GroNext Corporate House, 31, Navjivan Industrial Society, Vesu Canal Road, near Unique Hospital, Udhana, Surat, Gujarat 395002, India';
const GRIEVANCE_EMAIL = 'kashinath.t@gronext.in';
const PRIVACY_REQUEST = '**You › Report a problem › Privacy request**';

/** The one place the policy names legal forms of business (owner 26-11-2026). */
export const BUSINESS_PARTNER_DEFINITION =
  '**Business Partner:** the dealer business (company, firm or proprietorship) that GroNext supplies and that holds a myGroNext account.';

/** What a public legal page (privacy policy, terms of use) is made of: LegalPage shows it. */
export interface LegalDoc {
  pageTitle: string;
  title: string;
  /** Shown as "Effective date"; may hold a `[[placeholder]]`. */
  effective: string;
  lastUpdated: string;
  company: string;
  cin: string;
  address: string;
  /** Text above the summary box (the terms open with who the parties are). */
  intro?: PolicyBlock[];
  /** Heading of the summary box; "Summary" when not set. */
  summaryTitle?: string;
  summary: string[];
  sections: PolicySection[];
  /** A link to the sister page, shown in the footer. */
  otherPage?: { href: string; label: string };
}

export const POLICY: LegalDoc = {
  pageTitle: 'Privacy Policy | myGroNext',
  title: 'myGroNext Privacy Policy',
  effective: '26 November 2026',
  lastUpdated: '3 December 2026',
  company: COMPANY,
  cin: CIN,
  address: ADDRESS,
  otherPage: { href: '/terms', label: 'Terms of use' },
  /** The "Summary" box at the top: five lines. */
  summary: [
    'We collect only what we need to run your account, take your orders and keep your account safe.',
    'We never sell your data. No advertising, and no outside analytics or tracking companies.',
    'We do not use GPS. We note the approximate city of your internet connection, to help keep your account safe.',
    'Your data is stored on servers in India controlled by GroNext.',
    'You can ask to see, correct or delete your data, and complain to our Grievance Officer.',
  ],
  sections: [
    {
      id: 'introduction',
      title: 'Introduction and scope',
      blocks: [
        `myGroNext is the ordering and account service that **${COMPANY}** ("GroNext", "we", "us", "our") provides to its Business Partners, on the web at **my.gronext.in** and as a mobile app for Android and iPhone (together, "myGroNext"). GroNext is a company incorporated in India (CIN: **${CIN}**) with its registered and corporate office at ${ADDRESS}.`,
        'This Privacy Policy explains what personal data we collect when you use myGroNext, how we use, share, store and protect it, how long we keep it, and the rights you have. It applies to every person who signs in to myGroNext ("you", "your"). It does not cover websites or services of others that myGroNext may link to.',
        'In this policy:',
        {
          list: [
            BUSINESS_PARTNER_DEFINITION,
            '**Owner:** the person at a Business Partner whom GroNext records as its owner in myGroNext.',
            '**Personal data:** any information about you from which you can be identified.',
          ],
        },
        'This policy is published under the Information Technology Act, 2000 and the Information Technology (Reasonable Security Practices and Procedures and Sensitive Personal Data or Information) Rules, 2011, and is written to meet the Digital Personal Data Protection Act, 2023 and the rules made under it. It is an electronic record and needs no physical or digital signature.',
        'Your use of myGroNext is also covered by our [Terms of use](/terms).',
      ],
    },
    {
      id: 'consent',
      title: 'Your consent',
      blocks: [
        'myGroNext is only for the owners and staff of Business Partners. Nobody can sign up on their own: GroNext creates each login from its business records.',
        'The first time you sign in, myGroNext shows you a short privacy notice and asks you to agree. We record which notice you agreed to and when. If we later change this policy in a way that matters, myGroNext asks you to agree again.',
        `By agreeing and using myGroNext, you consent to us processing your personal data as this policy describes. You may withdraw your consent at any time through ${PRIVACY_REQUEST} or by writing to our Grievance Officer (section 16). Because myGroNext cannot work without this data, withdrawing consent means we close your login. Withdrawal does not affect what we did before it, or records the law requires us to keep.`,
        'Some processing does not depend on consent, where the law allows it: for example, keeping invoices and accounts as tax law requires, or answering a lawful request from an authority.',
      ],
    },
    {
      id: 'information-we-collect',
      title: 'Information we collect',
      blocks: [
        { sub: '3.1 Information you give us' },
        {
          list: [
            '**Orders:** the products and quantities you order, the delivery address you choose, your remarks and, if your order is collected from our warehouse, the name, phone number and vehicle number of the person collecting it.',
            '**Requests and problems you report:** the text you write, and any photos you choose to attach when you report a problem with an order (up to four photos, on the website).',
            '**Your choices:** your cart, wish list and saved items, your message settings, and whether you see products as a grid or a list.',
          ],
        },
        { sub: '3.2 Information from GroNext’s business records' },
        'Your login is created from GroNext’s own business records and accounting system, not from a sign-up form. From there we receive:',
        {
          list: [
            '**About you:** your name, mobile number, e-mail address (if recorded) and your role at your Business Partner.',
            '**About your Business Partner:** its name, customer code, GST number and addresses; invoices, credit notes, returns and their PDF copies; payments (including cheque numbers and bank names recorded against them) and amounts outstanding; and dispatch and delivery details such as the transporter, vehicle number and e-way bill.',
            '**GroNext team contacts:** the names of the GroNext staff who look after your account, so that you can reach them.',
          ],
        },
        { sub: '3.3 Information collected automatically' },
        {
          list: [
            '**Device and app details:** the type of device and browser you use (for example “Chrome on Windows”), the app version, and a record of each device you sign in from and choose to trust.',
            '**Sign-in and security records:** sign-in times, the one-time login codes we send you (stored only in a form that cannot be read back), failed attempts, and a log of important actions such as sign-ins from a new device, orders placed and documents downloaded. In the mobile app, if a screenshot is taken of a protected screen, we record which screen, the platform and the device.',
            '**IP address and approximate city:** we use your IP address to protect your account and stop misuse. We also note the **approximate city of your connection**, as our website security and network provider reports it from your IP address. This city is shown in your login alerts, so you can spot a sign-in that was not you, and is kept with a trusted device for up to 90 days. It is not your exact location and we do not use GPS.',
            '**How you use myGroNext:** we record what you do in myGroNext, on our own servers: sign-ins, the searches you make and how many results they found, the products, categories, brands, offers, orders, documents and letters you open, changes to your cart and wish list, orders placed, downloads, notifications opened and problems reported. Each record carries your name, your Business Partner, the device record, web or app, and the time. These records never contain prices, amounts, stock, your location, your IP address or anything you type, other than search words. We also count, without any name, searches that found nothing, and record which prices each Business Partner viewed on each day (without naming the person).',
          ],
        },
        { sub: '3.4 Information we do not collect' },
        'myGroNext does not ask for, or have access to, your GPS location, contacts, messages, microphone, camera or the files on your phone. We do not ask you for Aadhaar, passwords, card details, UPI PINs or bank login details, and myGroNext does not take payments. We do not use any outside analytics, advertising or crash-reporting service.',
      ],
    },
    {
      id: 'how-we-use',
      title: 'How we use your information',
      blocks: [
        'We use your personal data only for these purposes:',
        {
          list: [
            'to sign you in, keep your account secure, detect and stop fraud or misuse, and send login alerts to you and to your Business Partner’s Owner;',
            'to show your Business Partner’s account: products, prices, offers, outstanding, invoices, credit notes, returns and deliveries;',
            'to take your orders and pass them, with your requests and reported problems, to GroNext’s sales and accounting teams for approval, billing, delivery and support;',
            'to send you login codes, alerts and notices, and the order and account updates you choose, on WhatsApp, by e-mail and inside myGroNext;',
            'to show your recent views and search history, so you can find things again;',
            'to understand how myGroNext is used and improve it, for example which searches find nothing;',
            'to keep records and meet our obligations under tax, accounting and other laws, and to establish, exercise or defend legal claims.',
          ],
        },
        'Recording how you use myGroNext (section 3.3) is part of the service and cannot be turned off separately. We do not use your data for advertising, and we do not build profiles to sell.',
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies and local storage',
      blocks: [
        'The myGroNext website uses only the cookies it needs to sign you in and keep you signed in safely. We do not use advertising, analytics or tracking cookies, and no outside company places cookies through myGroNext.',
        {
          caption: 'What myGroNext stores in your browser or phone',
          head: ['Item', 'Purpose', 'How long'],
          rows: [
            ['Session cookie', 'Keeps you signed in', 'Until you sign out or the session ends'],
            ['Sign-in cookie', 'Links the steps of one sign-in', '10 minutes'],
            ['Trusted device cookie', 'Recognises a device you chose to trust', '90 days'],
            ['View setting (browser storage)', 'Remembers grid or list view', 'Until you clear it'],
            [
              'App storage (phone)',
              'Keeps your sign-in and a copy of your account for when you are offline, encrypted',
              'Deleted when you sign out',
            ],
          ],
        },
        'The sign-in page also runs a security check that tells people from automated programs, run by our website security provider under its own privacy policy. If you block cookies in your browser, you will not be able to sign in.',
      ],
    },
    {
      id: 'messages',
      title: 'Messages and your choices',
      blocks: [
        'We send messages on WhatsApp and by e-mail. Login codes, login alerts and important account notices are part of the service. Other updates, such as order and account updates, follow the message settings you choose in myGroNext.',
        'You can change your message settings at any time in myGroNext. You can also reply **STOP** to our WhatsApp messages: we keep a record of that request so that we keep respecting it, and we will still send a login code when you ask for one.',
      ],
    },
    {
      id: 'sharing',
      title: 'Sharing and disclosure',
      blocks: [
        '**We do not sell or rent your personal data**, and we do not share it with anyone for their own marketing. We share it only as follows.',
        {
          list: [
            '**Within GroNext:** with GroNext staff who serve your account (sales, accounts, warehouse, service and support), each seeing only what their work needs. Your orders and reported problems go to GroNext’s own sales and accounting systems.',
            '**Within your Business Partner:** other people at your Business Partner who have a myGroNext login see its account, orders and documents as their role allows. Your Business Partner’s Owner receives login alerts for its logins.',
            '**Service providers** who work for us under contract and only on our instructions (table below).',
            '**For legal reasons:** with courts, tax authorities, law enforcement or other authorities when the law requires it, and where we believe it is needed to prevent fraud, protect security, or protect the rights, property or safety of GroNext, our Business Partners or the public.',
            '**Business transfer:** if GroNext’s business, or a part of it, is merged, restructured or sold, your data may pass to the new owner, who must protect it at least as well as this policy does.',
          ],
        },
        {
          caption: 'Service providers',
          head: ['Service', 'What it receives'],
          rows: [
            [
              'Website security and network, including the sign-in security check',
              'All traffic to myGroNext, including your IP address',
            ],
            ['Messaging (WhatsApp)', 'Your mobile number and the message we send you'],
            ['E-mail', 'Your e-mail address and the message we send you'],
            [
              'Secure data storage in India',
              'The PDF copies of invoices and credit notes that we fetch for your account',
            ],
            [
              'App stores (Apple App Store, Google Play)',
              'Downloads of the app, under their own policies',
            ],
          ],
        },
      ],
    },
    {
      id: 'storage',
      title: 'Where we store your data',
      blocks: [
        'Your personal data is stored on servers in India controlled by GroNext, and our encrypted backups are kept under GroNext’s control. Some of the service providers listed in section 7 may process data outside India, for example to deliver a WhatsApp message. Any such transfer is made only as Indian law permits, and only for the purpose described.',
      ],
    },
    {
      id: 'security',
      title: 'Security',
      blocks: [
        'We follow reasonable security practices and procedures to protect your personal data from unauthorised access, use, change or disclosure. These include:',
        {
          list: [
            'encryption of data travelling between your device and myGroNext;',
            'sign-in with one-time codes sent to your mobile, and alerts when a new device signs in;',
            'login codes and security keys stored only in a form that cannot be read back;',
            'strict, role-based access for GroNext staff, and a log of important actions;',
            'on your phone, saved data is encrypted and deleted when you sign out;',
            'encrypted backups.',
          ],
        },
        'No system on the internet is completely secure, and we cannot guarantee it. Please keep your phone locked, never share a login code (GroNext will never ask you for one) and tell us at once if you notice anything unusual. If a personal data breach happens, we will inform you and the authorities as the law requires.',
      ],
    },
    {
      id: 'retention',
      title: 'Data retention',
      blocks: [
        'We keep personal data only as long as we need it for the purposes in this policy, or as long as the law requires. When the period ends, we delete it or keep it only in a form that does not identify you.',
        {
          caption: 'How long we keep your data',
          head: ['Data', 'How long'],
          rows: [
            ['Login codes and sign-in attempt records', '24 hours'],
            [
              'Signed-in sessions',
              'Phone app: up to 30 days (ends after 7 days unused). Computer: up to 12 hours (ends after 2 hours unused)',
            ],
            ['Trusted devices, with their approximate city', '90 days after last use'],
            ['Login alerts and notices waiting to be sent', '30 days after they are sent'],
            ['Notifications in myGroNext', '90 days'],
            ['Usage records', '24 months'],
            [
              'Recent views and search history',
              'Only the most recent entries; you can clear your search history at any time',
            ],
            ['Prices viewed by your Business Partner each day (no name)', '31 days'],
            ['Searches that found nothing (no name)', '[[period for searches that found nothing]]'],
            ['Orders and order change requests', '3 years after the order is sent'],
            ['Problems you report', 'Until resolved, then 2 years'],
            [
              'Photos attached to an order problem',
              'Deleted once passed to GroNext’s sales team; if they cannot be passed on, [[period for photos not passed on]]',
            ],
            [
              'Cart, wish list, saved items and letters read',
              'While your Business Partner’s account is open; deleted when it is closed',
            ],
            [
              'Invoices, payments and outstanding shown in myGroNext',
              'While your Business Partner’s account is open; GroNext keeps its own accounting records as long as the law requires',
            ],
            ['Your name, mobile, e-mail and role', 'While you have a login, then up to 1 year'],
            [
              'Invoices, credit notes and payments (GroNext’s own financial records)',
              'As long as Indian tax and company law requires',
            ],
            ['Records of setting up and changing logins', '[[period for login set-up records]]'],
            ['Security and audit log', '[[audit log period]]'],
            [
              'Server logs',
              'Replaced automatically as they fill up; at most [[server log period]]',
            ],
            ['Your WhatsApp STOP request', 'Kept, so that we keep respecting it'],
            ['Backups', '30 days on our server; [[off-site backup period]] off-site'],
          ],
        },
      ],
    },
    {
      id: 'your-rights',
      title: 'Your rights',
      blocks: [
        'Subject to the law, you have the right to:',
        {
          list: [
            '**Access:** get a summary of the personal data we hold about you, what we do with it, and who we have shared it with.',
            '**Correction and updating:** have inaccurate or incomplete data corrected or completed. Your name, mobile and e-mail come from GroNext’s records, so we correct them there.',
            '**Erasure:** have your personal data deleted when it is no longer needed, except what the law requires us to keep (such as invoices and accounting records).',
            '**Withdraw consent:** as described in section 2.',
            '**Grievance redressal:** complain to our Grievance Officer (section 16) and, if you are not satisfied, to the Data Protection Board of India.',
            '**Nomination:** name another person to exercise your rights if you die or become unable to do so.',
          ],
        },
        `**How to ask:** in myGroNext, open ${PRIVACY_REQUEST}, or write to our Grievance Officer from your registered e-mail address or mobile number. We may ask you to confirm your identity before we act. A Privacy request is acknowledged within 1 working day, and we answer every request within a reasonable time and in any case within 30 days.`,
      ],
    },
    {
      id: 'account-deletion',
      title: 'Account deletion',
      blocks: [
        'To delete your login, open **You**, then **Delete my account** in myGroNext, confirm with a code sent to your mobile number, and GroNext checks the request, usually within 30 days. Without the app, use the public page [my.gronext.in/delete-account](/delete-account). When GroNext approves it, your login is deleted within minutes.',
        `You can also open ${PRIVACY_REQUEST} in myGroNext and write “Please close my login and delete my data”, or e-mail ${GRIEVANCE_EMAIL} from your registered e-mail address. Our team handles every request.`,
        'When we close your login, you are signed out on every device and we delete your personal data, except records the law requires us to keep, such as orders and invoices, which we keep for the periods in section 10. Your Business Partner’s Owner can also ask GroNext to remove any login of that Business Partner. When a Business Partner stops using myGroNext, its account data, document copies, carts, wish lists, history and notifications are removed from myGroNext.',
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [
        'myGroNext is a business service for people aged 18 or over. GroNext creates logins only for the adult owners and staff of Business Partners, and we do not knowingly collect personal data of anyone under 18. If you believe we have, please write to our Grievance Officer and we will delete it.',
      ],
    },
    {
      id: 'third-party',
      title: 'Third-party links and services',
      blocks: [
        'myGroNext may link to, or open, websites and services of others, such as WhatsApp. Those services collect and use data under their own privacy policies, which we do not control, so please read them. Your phone maker, operating system and mobile network may also collect information about your use of your device; that is covered by their policies, not this one.',
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        'We may update this policy when our service, our practices or the law changes. The updated policy will be posted on this page with a new “Last updated” date. If a change matters, myGroNext will tell you and ask you to agree again before you continue. Please check this page from time to time.',
      ],
    },
    {
      id: 'grievance-officer',
      title: 'Grievance Officer and contact',
      blocks: [
        'In line with the Information Technology Act, 2000, the rules made under it and the Digital Personal Data Protection Act, 2023, our Grievance Officer handles questions, requests and complaints about your personal data:',
        {
          list: [
            'Name: Kashinath Tiwari',
            'Designation: Grievance Officer',
            `E-mail: ${GRIEVANCE_EMAIL}`,
            'Phone: 93277 89151 (Monday to Friday, 11 am to 5 pm)',
            `Post: Grievance Officer, ${COMPANY}, ${ADDRESS}`,
          ],
        },
        'We acknowledge every complaint within 1 working day and resolve it within 30 days of receipt. If you are not satisfied with our answer, you may complain to the Data Protection Board of India.',
        'For orders, prices, deliveries or your account, please contact your GroNext salesperson or use **You › Report a problem** in myGroNext.',
      ],
    },
    {
      id: 'governing-law',
      title: 'Governing law',
      blocks: [
        'This policy is governed by the laws of India. Any dispute about it is subject to the jurisdiction of the courts at Surat, Gujarat. If any part of this policy is found invalid, the rest of it stays in force.',
      ],
    },
  ] as PolicySection[],
};
