/**
 * The full myGroNext privacy notice (owner 23-11-2026, Ruling 398), shown on the "Read the full
 * privacy notice" page of the web and the app. The text is the owner's
 * (partner-portal/legal/myGroNext Privacy Notice.md), copied as written: the [placeholders] stay
 * until the owner fills them. Markdown, read by `noticeBlocks` (headings, lists, bold, rules).
 */
export const FULL_PRIVACY_NOTICE_MD: string =
  '# myGroNext Privacy Notice\n\n**Last updated:** [date of publishing]\n\nGroNext Future Private Limited ("GroNext", "we", "us") runs myGroNext, the ordering and account app for GroNext\'s business customers, on the web at my.gronext.in and as apps for Android and iPhone. This notice explains what information we collect when you use myGroNext, why we collect it, who can see it and what your rights are.\n\nmyGroNext is for businesses that buy from GroNext. By signing in and using myGroNext, you agree to the collection and use of information described in this notice. Recording how myGroNext is used is part of how the service works and cannot be switched off. If you do not agree, please do not use myGroNext. You can still buy from GroNext through your salesperson.\n\n---\n\n## 1. What information do we collect?\n\n### Information from GroNext\'s records\nWhen your firm is set up on myGroNext, we use the details GroNext already holds for your business account:\n- firm name, customer code, GST number, billing and delivery addresses\n- your name, your role in the firm and your mobile number, as given by your firm or your GroNext salesperson\n- your invoices, credit notes, goods returns, payments, ledger and outstanding with GroNext\n\n### Information you give us\n- your mobile number when you sign in\n- orders you place, your own order references and remarks\n- change requests and problems you report, and photos you attach\n- for a pickup you book: the name, mobile number or vehicle number of the person who collects it, if you give them\n\n### Information recorded when you use myGroNext\n- **Sign-in and security:** when you sign in, which device you use (a device name and an identifier created by myGroNext), the app version, and the login codes sent to you\n- **What you search for:** the words you type in search and how many results were found\n- **What you view:** products, product types, brands, customer offers, orders, documents and letters you open\n- **What you do:** items you add to or remove from your cart or wish list, orders you place, documents you download, notifications you open, announcements you see or close\n- **Technical records:** the date and time of each request, error reports, and the network (IP) address in our server logs\n\n### What we do not collect\n- your location\n- your contacts, photos, messages or files on your phone (only the photos you choose to attach to a problem you report are sent)\n- information from other apps on your phone\n- card or bank details. myGroNext does not take payments.\n\n---\n\n## 2. Why do we use it?\n\nWe use your information to:\n- **run your account:** show your products and prices, outstanding, invoices, orders and deliveries\n- **take and process your orders:** send them to GroNext for approval, billing and delivery, and show you their progress\n- **keep your account secure:** verify your sign-in, recognise your devices, stop misuse and investigate problems\n- **contact you about your account:** login codes, order updates, new invoices, deliveries and payment reminders, by app notification, WhatsApp or SMS\n- **improve our service:** understand which products and offers are looked for, what is missing from our range, where ordering is slow, and how myGroNext is used, so we can stock better and serve you better\n- **follow the law:** keep tax and accounting records, and answer lawful requests from authorities\n\nWe do not use your information for any purpose that is not related to your business with GroNext.\n\n---\n\n## 3. Who can see it?\n\n- **GroNext staff** who serve your account, such as your salesperson, the back office, credit and accounts, and the technical team that runs myGroNext. Each person sees only what their work needs.\n- **People in your firm** who use myGroNext see your firm\'s orders, documents and outstanding, as allowed by their role.\n- **Service providers** who help us run myGroNext, only for that purpose and bound to keep it confidential: delivery partners for your orders, and the services that send login codes and messages (WhatsApp, SMS).\n- **Authorities**, when the law requires it.\n\n**We never sell your information** and never share it with other companies for their own marketing. Your firm\'s information is never shown to another customer.\n\n---\n\n## 4. How do we protect it?\n\n- All connections to myGroNext are encrypted.\n- Your information is stored on GroNext\'s own servers in India.\n- Sign-in needs a one-time code sent to your registered mobile number, and you can see and remove signed-in devices.\n- On your phone, saved account information is encrypted and is deleted when you sign out, when your access ends, or when you switch firm.\n- Access is limited to the staff who need it, and access is recorded.\n\nPlease keep your phone locked, do not share login codes with anyone, and tell us at once if your phone is lost so we can remove it from your account.\n\n---\n\n## 5. How long do we keep it?\n\n- **Invoices, credit notes, payments and ledger:** as long as tax and accounting law requires (at least 8 years).\n- **Orders:** as long as your account is open, and then as long as the law requires.\n- **Usage records** (searches, views, cart and sign-in history): 24 months, then deleted.\n- **Server logs:** up to 12 months.\n- **Information saved on your phone:** until you sign out or your access ends.\n\n---\n\n## 6. Your rights\n\nUnder the Digital Personal Data Protection Act, 2023 and other Indian law, you can:\n- **ask what personal information we hold about you** and how we use it\n- **ask us to correct or update it,** for example a changed mobile number or name\n- **ask us to delete it** when it is no longer needed. Records the law requires us to keep, such as invoices and ledgers, cannot be deleted before their time.\n- **close your myGroNext access.** Your firm can ask GroNext to remove any person\'s access at any time.\n- **complain to our Grievance Officer** (below), and, if you are not satisfied, to the Data Protection Board of India\n- **nominate a person** to use these rights for you if you are unable to\n\nTo use any of these rights, write to the Grievance Officer. We will reply within 30 days.\n\n---\n\n## 7. Changes to this notice\n\nWe may update this notice when myGroNext or the law changes. We will show the new date at the top and tell you in the app when anything important changes. Using myGroNext after a change means you accept the updated notice.\n\n---\n\n## 8. Contact and Grievance Officer\n\n**GroNext Future Private Limited**\n[Registered office address]\nCIN: [CIN]\n\n**Grievance Officer:** [Name]\nEmail: [email]\nPhone: [phone, working days, hours]\nAddress: [as above]\n\nFor questions about your account, orders or ledger, call your GroNext salesperson or use "Call GroNext" in the app.\n';

/** One piece of the notice to draw: a heading (level 1-3), a paragraph, a list item or a rule. */
export type NoticeBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; spans: NoticeSpan[] }
  | { kind: 'para'; spans: NoticeSpan[] }
  | { kind: 'item'; spans: NoticeSpan[] }
  | { kind: 'rule' };
export interface NoticeSpan {
  text: string;
  bold: boolean;
}

/** `**bold**` runs; nothing else is markup (no links, no HTML). */
export function noticeSpans(line: string): NoticeSpan[] {
  const out: NoticeSpan[] = [];
  line.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
    if (part === '') return;
    const b = /^\*\*([^*]+)\*\*$/.exec(part);
    out.push(b ? { text: b[1] ?? '', bold: true } : { text: part, bold: false });
  });
  return out;
}

/** The notice as blocks: one per heading, list item, rule, or paragraph (lines joined). */
export function noticeBlocks(md: string = FULL_PRIVACY_NOTICE_MD): NoticeBlock[] {
  const blocks: NoticeBlock[] = [];
  let para: string[] = [];
  const end = () => {
    if (para.length > 0) blocks.push({ kind: 'para', spans: noticeSpans(para.join(' ')) });
    para = [];
  };
  for (const raw of md.split('\n')) {
    const line = raw.trim();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (line === '') end();
    else if (line === '---') {
      end();
      blocks.push({ kind: 'rule' });
    } else if (h) {
      end();
      blocks.push({
        kind: 'heading',
        level: (h[1] ?? '#').length as 1 | 2 | 3,
        spans: noticeSpans(h[2] ?? ''),
      });
    } else if (line.startsWith('- ')) {
      end();
      blocks.push({ kind: 'item', spans: noticeSpans(line.slice(2)) });
    } else para.push(line);
  }
  end();
  return blocks;
}
