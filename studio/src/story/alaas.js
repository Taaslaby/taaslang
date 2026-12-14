// The project always contains editable Sakha text, not translation keys.
// Russian captions cover the original sample only; unknown lines stay literal.
const copy = {
  intro: ['Ойуур кытыытыгар ньирэй чуораана иһиллэр.', 'У края леса звенит колокольчик телёнка.'],
  forest: ['Ойуур диэки', 'К лесу'],
  home: ['Дьиэ диэки', 'Домой'],
  first: ['Ньирэйи буллум. Кини от сии сылдьар!', 'Я нашёл телёнка. Он щиплет траву!'],
  second: ['Ийэбин ыҥырдым. Иккиэн ньирэйи буллубут.', 'Я позвал маму. Вместе мы нашли телёнка.'],
};

const ru = new Map(Object.values(copy));
export const caption = (text, lang) => lang === 'ru' ? ru.get(text) ?? text : text;

export function alaasPreset() {
  const block = value => ({ block: value });
  const scene = (PLACE, text, choice) => block({
    type: 'taas_story_place', fields: { PLACE },
    next: block({
      type: 'taas_story_line', fields: { TEXT: text[0] },
      ...(choice ? { next: block(choice) } : {}),
    }),
  });
  const choice = {
    type: 'taas_story_choice',
    fields: { LEFT: copy.forest[0], RIGHT: copy.home[0] },
    inputs: { A: scene('ойуур', copy.first), B: scene('дьиэ', copy.second) },
  };
  return { blocks: { languageVersion: 0, blocks: [{
    type: 'taas_on_start', x: 24, y: 20,
    inputs: { BODY: scene('алаас', copy.intro, choice) },
  }] } };
}
