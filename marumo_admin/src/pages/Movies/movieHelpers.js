export const MOVIE_STATUSES = ['DRAFT', 'PUBLISHED', 'COMING_SOON', 'NOW_SHOWING', 'ENDED', 'ARCHIVED'];

export const EMPTY_TRAILER = { title: '', url: '' };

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
  posterUrl: '',
  trailers: [{ ...EMPTY_TRAILER }],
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
  if (!movie) {
    return { ...EMPTY_MOVIE, trailers: [{ ...EMPTY_TRAILER }] };
  }
  const values = Object.fromEntries(
    Object.keys(EMPTY_MOVIE).map((key) => [key, movie[key] ?? EMPTY_MOVIE[key]])
  );
  const trailers = Array.isArray(movie.trailers) && movie.trailers.length > 0
    ? movie.trailers.map((trailer) => ({ title: trailer.title ?? '', url: trailer.url ?? '' }))
    : [{ ...EMPTY_TRAILER }];
  return { ...values, trailers };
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
    posterUrl: values.posterUrl.trim() || null,
    trailers: values.trailers
      .map((trailer) => ({
        title: trailer.title.trim() || null,
        url: trailer.url.trim(),
      }))
      .filter((trailer) => trailer.url.length > 0),
  };
}
