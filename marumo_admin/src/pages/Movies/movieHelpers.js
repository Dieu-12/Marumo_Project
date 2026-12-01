export const MOVIE_STATUSES = ['DRAFT', 'PUBLISHED', 'COMING_SOON', 'NOW_SHOWING', 'ENDED', 'ARCHIVED'];

export const EMPTY_MOVIE = {
  movieCode: '',
  title: '',
  slug: '',
  durationMinutes: '120',
  directorDisplay: '',
  originalLanguageCode: '',
  releaseDate: '',
  endDate: '',
  status: 'DRAFT',
  synopsis: '',
  isFeatured: false,
};

export const EMPTY_VERSION = {
  versionCode: '',
  versionName: '',
  audioLanguageId: '',
  subtitleLanguageId: '',
  formatId: '',
  isOriginalAudio: false,
  isActive: true,
};

export function toMovieFormValues(movie = null) {
  if (!movie) return { ...EMPTY_MOVIE };
  return Object.fromEntries(
    Object.keys(EMPTY_MOVIE).map((key) => [key, movie[key] ?? EMPTY_MOVIE[key]])
  );
}

export function buildMoviePayload(values) {
  return {
    ...values,
    movieCode: values.movieCode.trim(),
    title: values.title.trim(),
    slug: values.slug.trim(),
    durationMinutes: Number(values.durationMinutes),
    directorDisplay: values.directorDisplay.trim() || null,
    originalLanguageCode: values.originalLanguageCode.trim() || null,
    synopsis: values.synopsis.trim() || null,
    releaseDate: values.releaseDate || null,
    endDate: values.endDate || null,
  };
}
