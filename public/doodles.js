const drawings = {
  finance: 'M8 8 C9 24 7 40 9 56 C26 57 44 55 60 57 M15 47 C20 43 22 38 26 39 C31 41 32 33 37 29 C41 27 43 30 46 24 L56 11 M47 12 C50 12 53 11 57 10 C57 14 58 17 57 21',
  operations: 'M6 12 C12 11 18 12 24 11 C25 17 24 23 25 28 C18 29 12 28 6 29 C7 23 5 18 6 12 M26 20 C31 19 35 21 39 20 M35 16 L40 20 L35 25 M41 12 C47 11 53 13 59 12 C58 18 60 23 59 29 C53 28 47 30 41 29 C42 23 40 18 41 12 M50 31 C51 35 49 38 50 42 M46 38 L50 43 L55 38 M41 45 C47 44 53 46 59 45 C60 50 58 54 59 59 C53 60 47 58 41 59 C40 54 42 50 41 45',
  intelligence: 'M14 14 m-6 0 a6 6 0 1 0 12 1 a6 6 0 1 0 -12 -1 M14 48 m-6 0 a6 6 0 1 0 12 1 a6 6 0 1 0 -12 -1 M34 31 m-6 0 a6 6 0 1 0 12 1 a6 6 0 1 0 -12 -1 M54 14 m-6 0 a6 6 0 1 0 12 1 a6 6 0 1 0 -12 -1 M54 48 m-6 0 a6 6 0 1 0 12 1 a6 6 0 1 0 -12 -1 M19 18 L29 27 M19 45 L29 36 M39 28 L49 18 M39 35 L49 45',
  marketing: 'M8 26 C13 25 17 26 21 25 C31 22 38 16 46 9 C48 23 47 36 47 51 C39 44 31 39 21 38 C17 38 12 39 8 38 C7 34 9 30 8 26 M15 39 C16 45 17 51 20 57 C23 58 25 57 27 56 C25 50 24 45 24 40 M53 22 L60 18 M54 31 L62 31 M53 39 L60 44',
  language: 'M7 11 C22 8 42 9 57 11 C59 20 58 31 57 41 C48 43 38 42 29 43 C25 48 20 53 15 57 C17 52 17 47 17 43 C13 43 10 42 7 41 C5 31 6 20 7 11 M18 22 C27 21 36 23 46 22 M18 31 C24 30 31 32 37 31',
  software: 'M16 10 C17 24 15 40 16 54 M16 24 C19 33 34 28 46 21 M16 10 m-5 0 a5 5 0 1 0 10 1 a5 5 0 1 0 -10 -1 M16 55 m-5 0 a5 5 0 1 0 10 1 a5 5 0 1 0 -10 -1 M49 18 m-5 0 a5 5 0 1 0 10 1 a5 5 0 1 0 -10 -1',
  pencil: 'M10 54 C11 49 13 45 14 41 C25 30 36 20 47 9 C51 11 54 14 56 18 C45 29 34 40 23 51 C19 52 14 53 10 54 M14 41 C18 43 21 47 23 51 M41 15 C45 17 48 20 50 24',
};

const words = [
  [/financ|account|econom/i, 'finance'], [/operation|supply|logistic/i, 'operations'], [/intelligence|machine|data/i, 'intelligence'],
  [/market|brand|sales/i, 'marketing'], [/language|spanish|english|french|german/i, 'language'], [/software|program|develop|comput/i, 'software'],
];

export function doodle(name) {
  const key = words.find(([pattern]) => pattern.test(name))?.[1] || 'pencil';
  return `<svg class="doodle" viewBox="0 0 66 66" aria-hidden="true"><path d="${drawings[key]}"/></svg>`;
}
