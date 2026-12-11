import { useContext, useEffect, useRef, useState } from 'react';
import { useReadable } from '../ui/Readable';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll, Band } from '../ui/Bleed';
import {
  INVALIDATES,
  LETTER_KIND_LABEL,
  LetterResponse,
  LettersResponse,
  brandKit,
  brandMark,
  letterLogoSlug,
  letterMeta,
  type Letter,
  type LetterCard,
  type LetterKind,
} from '@mygronext/shared';
import { apiUrl } from '../api/client';
import { queryCache } from '../offline/cache';
import { PhotoAuth } from '../shop/ui';
import { fontFamily, r, t, TARGET } from '../theme';
import { recordUsage } from '../usage';
import { h } from './HomeScreen';
import { Icon } from './icons';
import { o_ } from './OutstandingScreen';
import { PdfButton } from './PdfButton';
import { AsOf, Chip, Notice, PageHead, SectionHeader, s as ui } from './ui';
import { useAccountQuery } from './useAccountQuery';
import { LogoMark, logoSource } from '../shop/BrandLogo';
import { StackView } from '../nav/StackView';
import { useStatusColumn } from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

type Filter = { kind?: LetterKind; brand?: string };

/** The rows shown for a filter, split into current and older (Ruling 401). Pure, for tests. */
export function lettersShown(
  letters: readonly LetterCard[],
  f: Filter,
): { current: LetterCard[]; older: LetterCard[] } {
  const shown = letters.filter(
    (l) =>
      (f.kind === undefined || l.kind === f.kind) &&
      (f.brand === undefined || l.brandCode === f.brand),
  );
  return { current: shown.filter((l) => !l.older), older: shown.filter((l) => l.older) };
}

/**
 * The tile at the start of a row: the brand's logo when it has one (Ruling 430), else its
 * initials, or the GroNext mark.
 */
function Mark({ brand }: { brand: string | null }) {
  const slug = letterLogoSlug(brand);
  const kit = slug === null ? null : brandKit(slug);
  const uri = kit === null ? null : logoSource(kit.key);
  if (kit !== null && kit.logo !== null && uri !== null)
    return (
      <View style={[l.mark, l.markLogo]} importantForAccessibility="no">
        <LogoMark
          uri={uri}
          aspect={kit.logo}
          weight={kit.weight}
          box={{ w: 36, h: 24 }}
          name={kit.name}
          fill={0.7}
        />
      </View>
    );
  return (
    <View style={[l.mark, brand === null && l.markG]} importantForAccessibility="no">
      <Text style={[l.markText, brand === null && l.markTextG]}>{brandMark(brand)}</Text>
    </View>
  );
}

/** One letter in a list. Pure. */
export function LetterRow({
  letter,
  onOpen,
}: {
  letter: LetterCard;
  onOpen: (id: string) => void;
}) {
  const m = letterMeta(letter);
  const fresh = letter.unread && !letter.older;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${fresh ? 'New. ' : ''}${letter.title}, ${m.kind}, ${letter.brand ?? 'GroNext'}, ${m.date}${m.valid ? `, ${m.valid}` : ''}`}
      onPress={() => onOpen(letter.id)}
      style={({ pressed }) => [l.row, pressed && pressedFx]}
    >
      <Mark brand={letter.brand} />
      <View style={l.main}>
        <View style={l.titleRow}>
          {fresh && <View style={l.dot} />}
          <Text style={[l.title, fresh && l.titleNew]} numberOfLines={2}>
            {letter.title}
          </Text>
        </View>
        <Text style={l.sub} numberOfLines={2}>
          <Text style={l.kind}>{m.kind}</Text>
          {`  ${letter.brand ?? 'GroNext'}  ${m.date}`}
          {m.valid && <Text style={letter.older ? l.ended : l.valid}>{`  ${m.valid}`}</Text>}
        </Text>
      </View>
      <Icon name="chevron" size={16} color={t.ink600} />
    </Pressable>
  );
}

/**
 * Ruling 401: Letters, over the You tab (Owner, Purchaser): chips by kind and brand, the current
 * letters, then Older (ended, kept 12 months). The list is one read, kept offline (Ruling 396).
 * A row opens the letter over the list; `initialOpen` (a letter notice) opens it at once.
 */
export function LettersScreen({
  onBack,
  initialOpen = null,
  initialBrand,
}: {
  onBack: () => void;
  initialOpen?: string | null;
  /** Ruling 418: opened from a brand store, on that brand's letters. */
  initialBrand?: string;
}) {
  const readable = useReadable();
  const column = useStatusColumn();
  const [open, setOpen] = useState<string | null>(initialOpen);
  const q = useAccountQuery('/letters', LettersResponse);
  const [f, setF] = useState<Filter>(initialBrand === undefined ? {} : { brand: initialBrand });
  // Ruling 449: a letter opened from a notice is the page itself (its Back closes Letters).
  const alone = open !== null && initialOpen !== null && open === initialOpen;
  const closeLetter = () => (alone ? onBack() : setOpen(null));
  const d = q.state === 'ok' ? q.data : undefined;
  const { current, older } = lettersShown(d?.letters ?? [], f);
  const chip = (key: string, label: string, on: boolean, next: Filter) => (
    <Chip key={key} label={label} on={on} onPress={() => setF(on ? {} : next)} />
  );
  const list = (
    <EdgeScroll style={h.scroll} contentContainerStyle={readable(h.body)}>
      <PageHead title="Letters" sub="Schemes, price changes and notices" onBack={onBack} />
      <Notice q={q} />
      {d && d.letters.length === 0 && (
        <Band style={ui.sheet}>
          <Text style={l.empty}>No letters yet</Text>
        </Band>
      )}
      {d && d.letters.length > 0 && (
        <>
          {(d.kinds.length > 1 || d.brands.length > 0) && (
            // Ruling 495: just under the head, beside the folded Duo's status column, the chips
            // scroll inside the content; their white band still reaches the edge
            <View style={column > 0 ? [l.chipBand, { paddingRight: column }] : undefined}>
              <EdgeScroll
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={o_.chips}
                style={l.chipBand}
              >
                {chip('all', 'All', f.kind === undefined && f.brand === undefined, {})}
                {d.kinds.map((k) =>
                  chip(`k-${k}`, LETTER_KIND_LABEL[k], f.kind === k, { kind: k }),
                )}
                {d.brands.map((b) =>
                  chip(`b-${b.code}`, b.name, f.brand === b.code, { brand: b.code }),
                )}
              </EdgeScroll>
            </View>
          )}
          <Band style={ui.sheet}>
            <SectionHeader title={`Current (${current.length})`} />
            {current.length === 0 ? (
              <Text style={l.empty}>No current letters</Text>
            ) : (
              current.map((x) => <LetterRow key={x.id} letter={x} onOpen={setOpen} />)
            )}
          </Band>
          {older.length > 0 && (
            <Band style={ui.sheet}>
              <SectionHeader title={`Older (${older.length})`} />
              <Text style={l.note}>Ended letters stay here for 12 months.</Text>
              {older.map((x) => (
                <LetterRow key={x.id} letter={x} onOpen={setOpen} />
              ))}
            </Band>
          )}
        </>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </EdgeScroll>
  );

  // Ruling 449: a letter opened from the list is a screen of its own over it (was swapped in its
  // place), so a swipe from the left edge or Android Back returns to the list, as its back arrow
  // does, instead of closing Letters; the list keeps its scroll and chips under it.
  return (
    <StackView
      onBack={closeLetter}
      layers={[
        ...(alone ? [] : [{ key: 'list', node: list }]),
        ...(open !== null
          ? [{ key: `letter-${open}`, node: <LetterScreen id={open} onBack={closeLetter} /> }]
          : []),
      ]}
    />
  );
}

/** One file of a letter: a picture shown here; a PDF in the phone's viewer. Open and Share. */
function LetterFileView({ letter, file }: { letter: Letter; file: Letter['files'][number] }) {
  const auth = useContext(PhotoAuth);
  const base = `/letters/${letter.id}/files/${file.id}`;
  return (
    <View style={l.file}>
      {file.type !== 'pdf' && auth !== null && (
        <Image
          accessibilityLabel={letter.title}
          source={{ uri: apiUrl(`${base}?as=view`), headers: auth, cache: 'reload' }}
          style={l.pic}
          resizeMode="contain"
        />
      )}
      <View style={l.fileRow}>
        <Icon name={file.type === 'pdf' ? 'documents' : 'box'} size={18} color={t.ink900} />
        <Text style={l.fileName} numberOfLines={2}>
          {file.name}
        </Text>
      </View>
      <PdfButton
        path={`${base}?as=download`}
        name={file.name}
        type={file.type}
        label={file.type === 'pdf' ? 'Open PDF' : 'Open'}
        a11y={file.name}
      />
    </View>
  );
}

/** One letter: the note and its files. Opening it is a `letter_view`; the list re-reads. */
export function LetterScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const readable = useReadable();
  const q = useAccountQuery(`/letters/${id}`, LetterResponse);
  const x = q.state === 'ok' ? q.data : undefined;
  const seen = useRef(false);
  useEffect(() => {
    if (!x || seen.current) return;
    seen.current = true;
    recordUsage('letter_view', x.id);
    queryCache.invalidate(...INVALIDATES.letterOpened);
  }, [x]);
  const m = x ? letterMeta(x) : null;
  return (
    <EdgeScroll style={h.scroll} contentContainerStyle={readable(h.body)}>
      <PageHead title="Letter" onBack={onBack} backLabel="Letters" />
      {q.state === 'not_found' ? (
        <Band style={ui.sheet}>
          <Text style={l.empty}>This letter is no longer shown.</Text>
        </Band>
      ) : (
        <Notice q={q} />
      )}
      {x && m && (
        <>
          <Band style={[ui.sheet, l.head]}>
            <Mark brand={x.brand} />
            <View style={l.main}>
              <Text style={l.bigTitle} accessibilityRole="header">
                {x.title}
              </Text>
              <Text style={l.sub}>
                <Text style={l.kind}>{m.kind}</Text>
                {`  ${x.brand ?? 'GroNext'}  Dated ${m.date}`}
                {m.valid && <Text style={x.older ? l.ended : l.valid}>{`  ${m.valid}`}</Text>}
              </Text>
            </View>
          </Band>
          {x.note && (
            <Band style={ui.sheet}>
              <Text style={l.text}>{x.note}</Text>
            </Band>
          )}
          <Band style={ui.sheet}>
            {x.files.map((file) => (
              <LetterFileView key={file.id} letter={x} file={file} />
            ))}
          </Band>
        </>
      )}
      {q.asOf && <AsOf asOf={q.asOf} />}
    </EdgeScroll>
  );
}

/** Home: "New letters", the unread current ones (at most 3); nothing when there are none. */
export function LettersStrip({
  may,
  onAll,
  onOpen,
}: {
  may: boolean;
  onAll: () => void;
  onOpen: (id: string) => void;
}) {
  const q = useAccountQuery(may ? '/letters' : null, LettersResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  const fresh = (d?.letters ?? []).filter((x) => x.unread && !x.older);
  if (!may || fresh.length === 0) return null;
  return (
    <Band style={ui.sheet}>
      <SectionHeader
        accent
        title={`New letters (${d?.unread ?? fresh.length})`}
        link="Show all"
        onLink={onAll}
      />
      {fresh.slice(0, 3).map((x) => (
        <LetterRow key={x.id} letter={x} onOpen={onOpen} />
      ))}
    </Band>
  );
}

const l = StyleSheet.create({
  chipBand: { backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.line300 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: t.line200,
  },
  mark: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    // home-hero redesign (owner 11-12-2026): every mark is a white tile with a hairline edge
    backgroundColor: t.cardBg,
  },
  // owner 11-12-2026 (no pastel fills on Home): GroNext's mark is the white tile with an orange edge
  markG: { borderColor: t.amber500, backgroundColor: t.cardBg },
  markLogo: { backgroundColor: t.cardBg },
  markText: { fontFamily: fontFamily.bold, fontSize: 15, color: t.ink900 },
  markTextG: { color: t.amber800 },
  main: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.amber600 },
  title: { flex: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  titleNew: { fontFamily: fontFamily.bold },
  bigTitle: { fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 26, color: t.ink900 },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: t.ink600 },
  kind: { fontFamily: fontFamily.semibold, color: t.ink900 },
  valid: { color: t.green700 },
  ended: { color: t.ink600 },
  note: { marginBottom: 4, fontFamily: fontFamily.regular, fontSize: 13, color: t.ink600 },
  empty: { fontFamily: fontFamily.regular, fontSize: 15, color: t.ink700 },
  head: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  text: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22, color: t.ink900 },
  file: { gap: 8, paddingVertical: 8 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TARGET },
  fileName: { flex: 1, fontFamily: fontFamily.semibold, fontSize: 15, color: t.ink900 },
  pic: {
    width: '100%',
    aspectRatio: 0.75,
    borderWidth: 1,
    borderColor: t.line300,
    borderRadius: r.tile,
    backgroundColor: t.tile,
  },
});
