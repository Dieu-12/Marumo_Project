import sql from 'mssql';
import { HttpError } from '../utils/validation.js';
import { PUBLIC_MOVIE_STATUSES, SHOWTIME_STATUSES } from '../constants/catalog.js';
import { validateMovieWindow } from '../utils/catalogValidation.js';
import { bookableShowtimeSql } from './showtimeEligibility.js';
import { readTicketPricingContext, priceTicketSelection } from './ticketPricingRepository.js';

const VERSION_COLUMNS = {
  versionCode: ['version_code', sql.VarChar(50)],
  versionName: ['version_name', sql.NVarChar(150)],
  audioLanguageId: ['audio_language_id', sql.SmallInt],
  subtitleLanguageId: ['subtitle_language_id', sql.SmallInt],
  formatId: ['format_id', sql.Int],
  isOriginalAudio: ['is_original_audio', sql.Bit],
  isActive: ['is_active', sql.Bit],
};

const SHOWTIME_COLUMNS = {
  showtimeCode: ['showtime_code', sql.VarChar(40)],
  branchId: ['branch_id', sql.BigInt],
  auditoriumId: ['auditorium_id', sql.BigInt],
  movieVersionId: ['movie_version_id', sql.BigInt],
  statusId: ['status_id', sql.SmallInt],
  startAt: ['start_at', sql.DateTime2],
  endAt: ['end_at', sql.DateTime2],
  preparationMinutes: ['preparation_minutes', sql.SmallInt],
  cleanupMinutes: ['cleanup_minutes', sql.SmallInt],
  baseTicketPrice: ['base_ticket_price', sql.Decimal(12, 2)],
  screeningTypeCode: ['screening_type_code', sql.VarChar(30)],
  salesOpenAt: ['sales_open_at', sql.DateTime2],
  salesCloseAt: ['sales_close_at', sql.DateTime2],
  createdByUserId: ['created_by_user_id', sql.BigInt],
};

const MOVIE_COLUMNS = {
  movieCode: ['movie_code', sql.VarChar(30)],
  title: ['title', sql.NVarChar(250)],
  slug: ['slug', sql.VarChar(280)],
  durationMinutes: ['duration_minutes', sql.SmallInt],
  originalTitle: ['original_title', sql.NVarChar(250)],
  synopsis: ['synopsis', sql.NVarChar(sql.MAX)],
  releaseDate: ['release_date', sql.Date],
  endDate: ['end_date', sql.Date],
  productionYear: ['production_year', sql.SmallInt],
  productionCompany: ['production_company', sql.NVarChar(200)],
  directorDisplay: ['director_display', sql.NVarChar(250)],
  originalLanguageCode: ['original_language_code', sql.VarChar(10)],
  status: ['status', sql.VarChar(20)],
  isFeatured: ['is_featured', sql.Bit],
};

function movieProjection(prefix = '') {
  return [
    `CONVERT(varchar(20), ${prefix}movie_id) AS id`,
    ...Object.entries(MOVIE_COLUMNS).map(([key, [column]]) => `${prefix}${column} AS ${key}`),
    `${prefix}created_at AS createdAt`,
    `${prefix}updated_at AS updatedAt`,
  ].join(', ');
}

function trailerListJson(movieRef) {
  return `(SELECT TOP (10) trailer_row.media_url AS url, trailer_row.title AS title
    FROM dbo.movie_media trailer_row
    WHERE trailer_row.movie_id = ${movieRef} AND trailer_row.media_type = 'TRAILER'
    ORDER BY CASE WHEN trailer_row.is_primary = 1 THEN 0 ELSE 1 END, trailer_row.display_order, trailer_row.media_id
    FOR JSON PATH)`;
}

const MOVIE_MEDIA_APPLIES = `
  OUTER APPLY (
    SELECT TOP (1) media_row.media_url AS url FROM dbo.movie_media media_row
    WHERE media_row.movie_id = dbo.movies.movie_id
      AND media_row.media_type = 'POSTER' AND media_row.is_primary = 1
    ORDER BY media_row.media_id DESC) posterMedia
  OUTER APPLY (
    SELECT TOP (1) media_row.media_url AS url FROM dbo.movie_media media_row
    WHERE media_row.movie_id = dbo.movies.movie_id
      AND media_row.media_type = 'TRAILER' AND media_row.is_primary = 1
    ORDER BY media_row.media_id DESC) trailerMedia`;

function movieReadProjection() {
  return `${movieProjection()}, posterMedia.url AS posterUrl, trailerMedia.url AS trailerUrl, ${trailerListJson('dbo.movies.movie_id')} AS trailers`;
}

function splitMovieMedia(movie) {
  const columns = { ...movie };
  const media = {};
  let trailers;
  if ('posterUrl' in columns) {
    media.posterUrl = columns.posterUrl;
    delete columns.posterUrl;
  }
  if ('trailers' in columns) {
    trailers = columns.trailers;
    delete columns.trailers;
  }
  return { columns, media, trailers };
}

async function writeMovieMedia(tx, movieId, media) {
  for (const [key, value] of Object.entries(media)) {
    const mediaType = key === 'posterUrl' ? 'POSTER' : null;
    if (!mediaType) continue;
    if (value === null) {
      await tx.request().input('movieId', sql.BigInt, movieId).input('mediaType', sql.VarChar(30), mediaType)
        .query(`DELETE FROM dbo.movie_media WHERE movie_id = @movieId AND media_type = @mediaType AND is_primary = 1;`);
      continue;
    }
    const updated = await tx.request().input('movieId', sql.BigInt, movieId).input('mediaType', sql.VarChar(30), mediaType)
      .input('url', sql.NVarChar(1000), value)
      .query(`UPDATE dbo.movie_media SET media_url = @url
        WHERE movie_id = @movieId AND media_type = @mediaType AND is_primary = 1;`);
    if (updated.rowsAffected[0] === 0) {
      await tx.request().input('movieId', sql.BigInt, movieId).input('mediaType', sql.VarChar(30), mediaType)
        .input('url', sql.NVarChar(1000), value)
        .query(`INSERT INTO dbo.movie_media (movie_id, media_type, media_url, is_primary, display_order)
          VALUES (@movieId, @mediaType, @url, 1, 0);`);
    }
  }
}

async function writeMovieTrailers(tx, movieId, trailers) {
  await tx.request().input('movieId', sql.BigInt, movieId)
    .query(`DELETE FROM dbo.movie_media WHERE movie_id = @movieId AND media_type = 'TRAILER';`);
  for (const [index, trailer] of trailers.entries()) {
    await tx.request().input('movieId', sql.BigInt, movieId)
      .input('url', sql.NVarChar(1000), trailer.url)
      .input('title', sql.NVarChar(200), trailer.title)
      .input('isPrimary', sql.Bit, index === 0)
      .input('displayOrder', sql.Int, index)
      .query(`INSERT INTO dbo.movie_media (movie_id, media_type, media_url, title, is_primary, display_order)
        VALUES (@movieId, 'TRAILER', @url, @title, @isPrimary, @displayOrder);`);
  }
}

function parseJsonList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function readMovieRow(executor, movieId) {
  const result = await executor.request().input('id', sql.BigInt, movieId)
    .query(`SELECT ${movieReadProjection()} FROM dbo.movies ${MOVIE_MEDIA_APPLIES} WHERE movie_id = @id;`);
  return mapMovie(result.recordset[0]);
}

function mapMovie(row) {
  if (!row) return null;
  return {
    ...row,
    releaseDate: row.releaseDate?.toISOString().slice(0, 10) ?? null,
    endDate: row.endDate?.toISOString().slice(0, 10) ?? null,
    trailers: parseJsonList(row.trailers),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function bindMovie(request, movie) {
  for (const [key, value] of Object.entries(movie)) {
    const [, type] = MOVIE_COLUMNS[key];
    const bound = (key === 'releaseDate' || key === 'endDate') && value !== null ? new Date(`${value}T00:00:00.000Z`) : value;
    request.input(key, type, bound);
  }
}

function conflict() {
  return new HttpError(409, 'MOVIE_CONFLICT', 'A movie with this movieCode or slug already exists.');
}

function movieWriteError(error) {
  if (error.number === 2601 || error.number === 2627) return conflict();
  if (error.number === 547 && error.message.includes('CK_movies_release_window')) {
    return new HttpError(400, 'INVALID_INPUT', 'endDate must not precede releaseDate.');
  }
  return error;
}

function versionConflict() {
  return new HttpError(409, 'MOVIE_VERSION_CONFLICT', 'A movie version with this versionCode already exists for this movie.');
}

function showtimeCodeTaken() {
  return new HttpError(409, 'SHOWTIME_CODE_TAKEN', 'A showtime with this showtimeCode already exists.');
}

function showtimeOverlap() {
  return new HttpError(409, 'SHOWTIME_CONFLICT', 'The auditorium already has a showtime overlapping this time window.');
}

function invalidReference(message) {
  return new HttpError(400, 'INVALID_INPUT', message);
}

const DATETIME_COLUMNS = { startAt: 'start_at', endAt: 'end_at', salesOpenAt: 'sales_open_at', salesCloseAt: 'sales_close_at' };

function toStamp(value) {
  return value === null ? null : value.toISOString().slice(0, 19);
}

export function showtimesConflict(a, b) {
  const at = (value) => Date.parse(`${value}Z`);
  const aStart = at(a.startAt) - a.preparationMinutes * 60000;
  const aEnd = at(a.endAt) + a.cleanupMinutes * 60000;
  const bStart = at(b.startAt) - b.preparationMinutes * 60000;
  const bEnd = at(b.endAt) + b.cleanupMinutes * 60000;
  return aStart < bEnd && bStart < aEnd;
}

function versionProjection(prefix = '') {
  return [
    `CONVERT(varchar(20), ${prefix}movie_version_id) AS id`,
    `CONVERT(varchar(20), ${prefix}movie_id) AS movieId`,
    ...Object.entries(VERSION_COLUMNS).map(([key, [column]]) => `${prefix}${column} AS ${key}`),
    `${prefix}created_at AS createdAt`,
  ].join(', ');
}

function mapMovieVersion(row) {
  if (!row) return null;
  return { ...row, createdAt: row.createdAt.toISOString() };
}

function bindVersion(request, version) {
  for (const [key, value] of Object.entries(version)) {
    request.input(key, VERSION_COLUMNS[key][1], value);
  }
}

function versionWriteError(error) {
  if (error.number === 2601 || error.number === 2627) return versionConflict();
  if (error.number === 547 && error.message.includes('FK_movie_versions_audio_language')) return invalidReference('audioLanguageId does not exist.');
  if (error.number === 547 && error.message.includes('FK_movie_versions_subtitle_language')) return invalidReference('subtitleLanguageId does not exist.');
  if (error.number === 547 && error.message.includes('FK_movie_versions_formats')) return invalidReference('formatId does not exist.');
  if (error.number === 547 && error.message.includes('FK_movie_versions_movies')) return invalidReference('movieId does not exist.');
  return error;
}

function showtimeProjection(prefix = '') {
  return [
    `CONVERT(varchar(20), ${prefix}showtime_id) AS id`,
    ...Object.entries(SHOWTIME_COLUMNS)
      .filter(([key]) => key !== 'statusId')
      .map(([key, [column]]) => (key.endsWith('Id') ? `CONVERT(varchar(20), ${prefix}${column}) AS ${key}` : `${prefix}${column} AS ${key}`)),
    'st.status_code AS status',
    `${prefix}created_at AS createdAt`,
    `${prefix}updated_at AS updatedAt`,
  ].join(', ');
}

function mapShowtime(row) {
  if (!row) return null;
  return {
    ...row,
    startAt: toStamp(row.startAt),
    endAt: toStamp(row.endAt),
    salesOpenAt: toStamp(row.salesOpenAt),
    salesCloseAt: toStamp(row.salesCloseAt),
    baseTicketPrice: Number(row.baseTicketPrice),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function bindShowtime(request, showtime) {
  for (const [key, value] of Object.entries(showtime)) {
    const [, type] = SHOWTIME_COLUMNS[key];
    const bound = key in DATETIME_COLUMNS && value !== null ? new Date(`${value}Z`) : value;
    request.input(key, type, bound);
  }
}

function showtimeWriteError(error) {
  if (error.number === 51007) return invalidReference('The auditorium has no enabled seats in its published layout.');
  if (error.number === 8115) return invalidReference('baseTicketPrice plus the seat surcharge exceeds the supported price range.');
  if (error.number === 2601 || error.number === 2627) return showtimeCodeTaken();
  if (error.number === 547 && error.message.includes('CK_showtimes_sales_window')) return invalidReference('salesCloseAt must be after salesOpenAt.');
  if (error.number === 547 && error.message.includes('CK_showtimes_time_window')) return invalidReference('endAt must be after startAt.');
  if (error.number === 547) return invalidReference('A referenced record does not exist.');
  return error;
}

function publicMovie(row) {
  return {
    id: row.id,
    title: row.title,
    originalTitle: row.originalTitle,
    slug: row.slug,
    synopsis: row.synopsis,
    durationMinutes: row.durationMinutes,
    releaseDate: row.releaseDate,
    endDate: row.endDate,
    productionYear: row.productionYear,
    productionCompany: row.productionCompany,
    directorDisplay: row.directorDisplay,
    originalLanguageCode: row.originalLanguageCode,
    status: row.status,
    isFeatured: row.isFeatured,
    ratingCode: null,
    posterImage: row.posterUrl ?? null,
    trailerUrl: row.trailers?.[0]?.url ?? row.trailerUrl ?? null,
    trailers: row.trailers ?? [],
    genres: [],
    formats: [],
  };
}

export function memoryStamp(value) {
  return new Date(/[Zz]$/.test(value) ? value : `${value}Z`).toISOString();
}

export function publicShowtime(row, movieId) {
  return {
    id: row.id,
    showtimeCode: row.showtimeCode,
    movieId,
    movieVersionId: row.movieVersionId,
    branchId: row.branchId,
    branchName: null,
    branchAddress: null,
    branchCity: null,
    auditoriumId: row.auditoriumId,
    auditoriumName: null,
    formatCode: null,
    formatName: '2D',
    startAt: memoryStamp(row.startAt),
    endAt: memoryStamp(row.endAt),
    baseTicketPrice: row.baseTicketPrice,
    status: row.status,
  };
}

function publicMovieJson(value) {
  return value === null || value === undefined || value === '' ? [] : JSON.parse(value);
}

function mapPublicMovie(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    originalTitle: row.originalTitle,
    slug: row.slug,
    synopsis: row.synopsis,
    durationMinutes: row.durationMinutes,
    releaseDate: row.releaseDate?.toISOString().slice(0, 10) ?? null,
    endDate: row.endDate?.toISOString().slice(0, 10) ?? null,
    productionYear: row.productionYear,
    productionCompany: row.productionCompany,
    directorDisplay: row.directorDisplay,
    originalLanguageCode: row.originalLanguageCode,
    status: row.status,
    isFeatured: Boolean(row.isFeatured),
    ratingCode: row.ratingCode ?? null,
    posterImage: row.posterImage ?? null,
    trailerUrl: row.trailerUrl ?? null,
    trailers: parseJsonList(row.trailers),
    genres: publicMovieJson(row.genres),
    formats: publicMovieJson(row.formats),
  };
}

function sqlList(values) {
  return values.map((value) => `'${value}'`).join(', ');
}

const PUBLIC_SHOWTIME_SELECT = `SELECT
    CONVERT(varchar(20), s.showtime_id) AS id,
    s.showtime_code AS showtimeCode,
    CONVERT(varchar(20), mv.movie_id) AS movieId,
    CONVERT(varchar(20), s.movie_version_id) AS movieVersionId,
    CONVERT(varchar(20), s.branch_id) AS branchId,
    b.branch_name AS branchName,
    ba.street_address AS branchAddress,
    province.unit_name AS branchCity,
    CONVERT(varchar(20), s.auditorium_id) AS auditoriumId,
    a.auditorium_name AS auditoriumName,
    f.format_code AS formatCode,
    f.format_name AS formatName,
    s.start_at AS startAt,
    s.end_at AS endAt,
    s.base_ticket_price AS baseTicketPrice,
    s.screening_type_code AS screeningTypeCode,
    st.status_code AS status,
    (SELECT COUNT(*) FROM dbo.showtime_seats available_seat
      WHERE available_seat.showtime_id = s.showtime_id AND available_seat.seat_status = 'AVAILABLE') AS availableSeats,
    (SELECT COUNT(*) FROM dbo.showtime_seats inventory_seat
      WHERE inventory_seat.showtime_id = s.showtime_id) AS totalSeats,
    CONVERT(bit, 1) AS isBookable
  FROM dbo.showtimes s
  JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
  JOIN dbo.movie_versions mv ON mv.movie_version_id = s.movie_version_id AND mv.is_active = 1
  JOIN dbo.movies publicMovie ON publicMovie.movie_id = mv.movie_id AND publicMovie.status IN ('NOW_SHOWING', 'COMING_SOON', 'PUBLISHED')
  JOIN dbo.screening_formats f ON f.format_id = mv.format_id AND f.is_active = 1
  JOIN dbo.branches b ON b.branch_id = s.branch_id AND b.status = 'ACTIVE'
  JOIN dbo.auditoriums a ON a.auditorium_id = s.auditorium_id AND a.branch_id = s.branch_id AND a.is_active = 1
  OUTER APPLY (
    SELECT TOP (1) addr.street_address, addr.ward_unit_id
    FROM dbo.branch_addresses addr
    WHERE addr.branch_id = s.branch_id
    ORDER BY addr.is_primary DESC, addr.address_id
  ) ba
  LEFT JOIN dbo.administrative_units ward ON ward.unit_id = ba.ward_unit_id
  LEFT JOIN dbo.administrative_units province ON province.unit_id = ward.parent_unit_id`;

function mapPublicShowtimeRow(row) {
  return {
    id: row.id,
    showtimeCode: row.showtimeCode,
    movieId: row.movieId,
    movieVersionId: row.movieVersionId,
    branchId: row.branchId,
    branchName: row.branchName,
    branchAddress: row.branchAddress,
    branchCity: row.branchCity,
    auditoriumId: row.auditoriumId,
    auditoriumName: row.auditoriumName,
    formatCode: row.formatCode,
    formatName: row.formatName,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    baseTicketPrice: Number(row.baseTicketPrice),
    screeningTypeCode: row.screeningTypeCode,
    status: row.status,
    availableSeats: Number(row.availableSeats),
    totalSeats: Number(row.totalSeats),
    isBookable: Boolean(row.isBookable),
  };
}

export function createMemoryMovieRepository() {
  const movies = new Map();
  const versions = new Map();
  const showtimes = [];
  let nextId = 1n;
  let nextVersionId = 1n;
  let nextShowtimeId = 1n;

  function unique(movie, ownId) {
    if ([...movies.values()].some((row) => row.id !== ownId && (row.movieCode.toLowerCase() === movie.movieCode.toLowerCase() || row.slug.toLowerCase() === movie.slug.toLowerCase()))) {
      throw conflict();
    }
  }

  function storeShowtime(input, createdByUserId, at) {
    const row = {
      ...input,
      id: String(nextShowtimeId++),
      createdByUserId,
      createdAt: new Date(at).toISOString(),
      updatedAt: new Date(at).toISOString(),
    };
    showtimes.push(row);
  return { ...row };
  }

  function hasPublicBookableShowtime(movieId, at) {
    return showtimes.some((row) =>
      versions.get(row.movieVersionId)?.movieId === movieId
      && ['SCHEDULED', 'OPEN_FOR_BOOKING'].includes(row.status)
      && Date.parse(memoryStamp(row.startAt)) > at
      && (!row.salesOpenAt || Date.parse(memoryStamp(row.salesOpenAt)) <= at)
      && (!row.salesCloseAt || Date.parse(memoryStamp(row.salesCloseAt)) > at)
    );
  }

  return {
    async createMovie(movie, at) {
      unique(movie);
      validateMovieWindow(movie);
      const row = { ...movie, id: String(nextId++), createdAt: new Date(at).toISOString(), updatedAt: new Date(at).toISOString() };
      movies.set(row.id, row);
  return { ...row };
    },
    async findMovie(id) {
      const row = movies.get(id);
      return row ? { ...row } : null;
    },
    async listMovies({ after, limit, status }) {
      return [...movies.values()]
        .filter((row) => BigInt(row.id) > BigInt(after) && (status === null || row.status === status))
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
    async listPublicMovies({ after, limit, status }, at = Date.now()) {
      return [...movies.values()]
        .filter((row) => BigInt(row.id) > BigInt(after) && PUBLIC_MOVIE_STATUSES.includes(row.status) && (status === null || row.status === status)
          && (row.status === 'COMING_SOON' || hasPublicBookableShowtime(row.id, at)))
        .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
        .slice(0, limit)
        .map(publicMovie);
    },
    async findPublicMovieBySlug(slug, at = Date.now()) {
      const row = [...movies.values()].find((candidate) => candidate.slug === slug && PUBLIC_MOVIE_STATUSES.includes(candidate.status)
        && (candidate.status === 'COMING_SOON' || hasPublicBookableShowtime(candidate.id, at)));
      return row ? publicMovie(row) : null;
    },
    async findBookableShowtime(showtimeId, at) {
      const row = showtimes.find((candidate) => candidate.id === showtimeId && ['SCHEDULED', 'OPEN_FOR_BOOKING'].includes(candidate.status));
      if (!row) return null;
      const bookable = Date.parse(memoryStamp(row.startAt)) > at
        && (row.salesOpenAt === null || Date.parse(memoryStamp(row.salesOpenAt)) <= at)
        && (row.salesCloseAt === null || Date.parse(memoryStamp(row.salesCloseAt)) > at);
  return { ...row, bookable };
    },
    async listPublicShowtimes() {
      return [];
    },
    async getPublicShowtimeSeats() {
      return null;
    },
    async updateMovie(id, patch, at) {
      const previous = movies.get(id);
      if (!previous) return null;
      const movie = { ...previous, ...patch, updatedAt: new Date(at).toISOString() };
      unique(movie, id);
      validateMovieWindow(movie);
      movies.set(id, movie);
  return { ...movie };
    },
    async createMovieVersion(movieId, version, at) {
      if ([...versions.values()].some((row) => row.movieId === movieId && row.versionCode.toLowerCase() === version.versionCode.toLowerCase())) {
        throw versionConflict();
      }
      const row = { ...version, id: String(nextVersionId++), movieId, createdAt: new Date(at).toISOString() };
      versions.set(row.id, row);
  return { ...row };
    },
    async createShowtime(input, createdByUserId, at) {
      if (!versions.get(input.movieVersionId)) throw invalidReference('movieVersionId does not exist.');
      if (showtimes.some((row) => row.showtimeCode.toLowerCase() === input.showtimeCode.toLowerCase())) throw showtimeCodeTaken();
      const clash = showtimes.find((row) => row.auditoriumId === input.auditoriumId && row.status !== 'CANCELLED' && showtimesConflict(row, input));
      if (clash) throw showtimeOverlap();
      return storeShowtime(input, createdByUserId, at);
    },
    async updateShowtime(showtimeId, patch, _actorUserId, at) {
      const index = showtimes.findIndex((row) => row.id === showtimeId);
      if (index === -1) return null;
      const current = showtimes[index];
      if (current.status === 'COMPLETED' && (Object.keys(patch).some((key) => key !== 'status') || patch.status !== 'COMPLETED')) {
        throw new HttpError(409, 'SHOWTIME_TERMINAL', 'Completed showtimes cannot be modified.');
      }
      const next = { ...current, ...patch, updatedAt: new Date(at).toISOString() };
      const movie = movies.get(versions.get(next.movieVersionId)?.movieId);
      if (next.endAt <= next.startAt) throw invalidReference('endAt must be after startAt.');
      if (movie && Date.parse(`${next.endAt}Z`) - Date.parse(`${next.startAt}Z`) < movie.durationMinutes * 60000) {
        throw invalidReference('endAt must allow the full movie duration.');
      }
      if (next.salesOpenAt && next.salesCloseAt && next.salesCloseAt <= next.salesOpenAt) {
        throw invalidReference('salesCloseAt must be after salesOpenAt.');
      }
      if (next.status !== 'CANCELLED') {
        const clash = showtimes.find((row) => row.id !== showtimeId && row.auditoriumId === next.auditoriumId && row.status !== 'CANCELLED' && showtimesConflict(row, next));
        if (clash) throw showtimeOverlap();
      }
      showtimes[index] = next;
  return { ...next, statusCode: next.status, movieId: versions.get(next.movieVersionId)?.movieId, seatCount: 0 };
    },
    async catalogOptions() {
  return { languages: [], formats: [], branches: [], auditoriums: [], showtimeStatuses: [] };
    },
    async listMovieVersions(movieId) {
      return [...versions.values()].filter((row) => row.movieId === movieId).map((row) => ({ ...row }));
    },
    async listShowtimes({ after, limit, branchId, movieId }) {
      return showtimes
        .filter((row) => BigInt(row.id) > BigInt(after) && (branchId === null || row.branchId === branchId)
          && (movieId === null || versions.get(row.movieVersionId)?.movieId === movieId))
        .sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1)
        .slice(0, limit)
        .map((row) => ({ ...row, movieId: versions.get(row.movieVersionId)?.movieId, seatCount: 0 }));
    },
    async findShowtime(showtimeId) {
      const row = showtimes.find((candidate) => candidate.id === showtimeId);
      if (!row) return null;
      return {
        ...row,
        statusCode: row.status,
        movieId: versions.get(row.movieVersionId)?.movieId ?? null,
        seatCount: 0,
        seats: [],
        scheduleChanges: [],
      };
    },
  };
}

export function createSqlMovieRepository(pool) {
  const publicMovieProjection = [
    'CONVERT(varchar(20), m.movie_id) AS id',
    'm.title AS title',
    'm.original_title AS originalTitle',
    'm.slug AS slug',
    'm.synopsis AS synopsis',
    'm.duration_minutes AS durationMinutes',
    'm.release_date AS releaseDate',
    'm.end_date AS endDate',
    'm.production_year AS productionYear',
    'm.production_company AS productionCompany',
    'm.director_display AS directorDisplay',
    'm.original_language_code AS originalLanguageCode',
    'm.status AS status',
    'm.is_featured AS isFeatured',
    'rating.rating_code AS ratingCode',
    `(SELECT TOP (100) g.genre_code AS code, g.genre_name AS name
      FROM dbo.movie_genres mg
      JOIN dbo.genres g ON g.genre_id = mg.genre_id
      WHERE mg.movie_id = m.movie_id
      ORDER BY g.display_order, g.genre_code
      FOR JSON PATH) AS genres`,
    `(SELECT DISTINCT TOP (100) f.format_code AS code, f.format_name AS name
      FROM dbo.movie_versions mv
      JOIN dbo.screening_formats f ON f.format_id = mv.format_id
      WHERE mv.movie_id = m.movie_id AND mv.is_active = 1
      ORDER BY f.format_code
      FOR JSON PATH) AS formats`,
    'posterUrlMedia.url AS posterImage',
    'trailerUrlMedia.url AS trailerUrl',
    `${trailerListJson('m.movie_id')} AS trailers`,
  ].join(', ');
  const publicMovieRating = `OUTER APPLY (
    SELECT TOP (1) r.rating_code
    FROM dbo.movie_content_ratings r
    WHERE r.movie_id = m.movie_id
    ORDER BY CASE WHEN r.country_code = 'VN' THEN 0 ELSE 1 END, r.movie_content_rating_id
  ) rating`;
  const publicMovieMedia = `
    OUTER APPLY (
      SELECT TOP (1) media_row.media_url AS url FROM dbo.movie_media media_row
      WHERE media_row.movie_id = m.movie_id
        AND media_row.media_type = 'POSTER' AND media_row.is_primary = 1
      ORDER BY media_row.media_id DESC) posterUrlMedia
    OUTER APPLY (
      SELECT TOP (1) media_row.media_url AS url FROM dbo.movie_media media_row
      WHERE media_row.movie_id = m.movie_id
        AND media_row.media_type = 'TRAILER' AND media_row.is_primary = 1
      ORDER BY media_row.media_id DESC) trailerUrlMedia`;
  const publicStatusFilter = `m.status IN (${sqlList(PUBLIC_MOVIE_STATUSES)})`;
  const publicBookableFilter = (at) => `(m.status = 'COMING_SOON' OR EXISTS (
    SELECT 1
    FROM dbo.showtimes s
    JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
    JOIN dbo.movie_versions mv ON mv.movie_version_id = s.movie_version_id
      AND mv.movie_id = m.movie_id AND mv.is_active = 1
    WHERE ${bookableShowtimeSql(at)}
  ))`;

  const SHOWTIME_ENRICHED_SELECT = `${showtimeProjection('s.')},
    CONVERT(varchar(20), mv.movie_id) AS movieId, m.title AS movieTitle,
    mv.version_name AS versionName, b.branch_name AS branchName,
    a.auditorium_name AS auditoriumName, f.format_name AS formatName,
    st.status_code AS statusCode,
    (SELECT COUNT(*) FROM dbo.showtime_seats ss WHERE ss.showtime_id = s.showtime_id) AS seatCount
    FROM dbo.showtimes s
    JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
    JOIN dbo.movie_versions mv ON mv.movie_version_id = s.movie_version_id
    JOIN dbo.movies m ON m.movie_id = mv.movie_id
    JOIN dbo.branches b ON b.branch_id = s.branch_id
    JOIN dbo.auditoriums a ON a.auditorium_id = s.auditorium_id
    JOIN dbo.screening_formats f ON f.format_id = mv.format_id`;

  return {
    async catalogOptions() {
      const result = await pool.request().query(`
        SELECT language_id AS id, language_code AS code, language_name AS name
          FROM dbo.languages WHERE is_active = 1 ORDER BY language_id;
        SELECT format_id AS id, format_code AS code, format_name AS name
          FROM dbo.screening_formats WHERE is_active = 1 ORDER BY format_id;
        SELECT CONVERT(varchar(20), branch_id) AS id, branch_name AS name
          FROM dbo.branches WHERE status = 'ACTIVE' ORDER BY branch_id;
        SELECT CONVERT(varchar(20), a.auditorium_id) AS id,
          CONVERT(varchar(20), a.branch_id) AS branchId, a.auditorium_name AS name,
          (SELECT COUNT(*) FROM dbo.seats s
            JOIN dbo.seat_types t ON t.seat_type_id = s.seat_type_id AND t.is_active = 1
            JOIN dbo.seat_layout_versions lv ON lv.auditorium_id = s.auditorium_id AND lv.version_status = 'PUBLISHED'
            JOIN dbo.seat_layout_version_seats ls ON ls.layout_version_id = lv.layout_version_id AND ls.seat_id = s.seat_id AND ls.is_enabled = 1
            WHERE s.auditorium_id = a.auditorium_id AND s.seat_status = 'ACTIVE') AS capacity
          FROM dbo.auditoriums a JOIN dbo.branches b ON b.branch_id = a.branch_id
          WHERE a.is_active = 1 AND b.status = 'ACTIVE' ORDER BY a.auditorium_id;
        SELECT CONVERT(varchar(20), af.auditorium_id) AS auditoriumId, af.format_id AS formatId
          FROM dbo.auditorium_screening_formats af
          JOIN dbo.screening_formats f ON f.format_id = af.format_id AND f.is_active = 1
          WHERE af.is_active = 1 ORDER BY af.auditorium_id, af.format_id;
        SELECT status_id AS id, status_code AS code, status_name AS name
          FROM dbo.showtime_statuses WHERE is_active = 1 AND status_code IN (${sqlList(SHOWTIME_STATUSES)})
          ORDER BY display_order, status_id;
      `);
  return {
        languages: result.recordsets[0],
        formats: result.recordsets[1],
        branches: result.recordsets[2],
        auditoriums: result.recordsets[3].map((row) => ({ ...row, formatIds: result.recordsets[4]
          .filter((format) => format.auditoriumId === row.id).map((format) => format.formatId) })),
        showtimeStatuses: result.recordsets[5],
      };
    },
    async listMovieVersions(movieId) {
      const result = await pool.request().input('movieId', sql.BigInt, movieId)
        .query(`SELECT ${versionProjection()} FROM dbo.movie_versions WHERE movie_id = @movieId ORDER BY movie_version_id;`);
      return result.recordset.map(mapMovieVersion);
    },
    async createMovie(movie, _at) {
      const { columns, media, trailers } = splitMovieMedia(movie);
      const keys = Object.keys(columns);
      const tx = new sql.Transaction(pool);
      try {
        await tx.begin();
        const insertRequest = tx.request();
        bindMovie(insertRequest, columns);
        const inserted = await insertRequest.query(
          `INSERT INTO dbo.movies (${keys.map((key) => MOVIE_COLUMNS[key][0]).join(', ')})
           OUTPUT CONVERT(varchar(20), inserted.movie_id) AS id
           VALUES (${keys.map((key) => `@${key}`).join(', ')});`,
        );
        const movieId = inserted.recordset[0].id;
        await writeMovieMedia(tx, movieId, media);
        if (trailers !== undefined) await writeMovieTrailers(tx, movieId, trailers);
        const row = await readMovieRow(tx, movieId);
        await tx.commit();
        return row;
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw movieWriteError(error);
      }
    },
    async findMovie(id) {
      return readMovieRow(pool, id);
    },
    async listMovies({ after, limit, status }) {
      const result = await pool.request()
        .input('after', sql.BigInt, after)
        .input('limit', sql.Int, limit)
        .input('status', sql.VarChar(20), status)
        .query(`SELECT TOP (@limit) ${movieReadProjection()} FROM dbo.movies ${MOVIE_MEDIA_APPLIES}
          WHERE movie_id > @after AND (@status IS NULL OR status = @status)
          ORDER BY movie_id;`);
      return result.recordset.map(mapMovie);
    },
    async listPublicMovies({ after, limit, status }, at = Date.now()) {
      const result = await pool.request()
        .input('after', sql.BigInt, after)
        .input('limit', sql.Int, limit)
        .input('status', sql.VarChar(20), status)
        .input('at', sql.DateTime2, new Date(at))
        .query(`SELECT TOP (@limit) ${publicMovieProjection}
          FROM dbo.movies m
          ${publicMovieRating}
          ${publicMovieMedia}
          WHERE m.movie_id > @after AND ${publicStatusFilter}
            AND (@status IS NULL OR m.status = @status)
            AND ${publicBookableFilter('@at')}
          ORDER BY m.movie_id;`);
      return result.recordset.map(mapPublicMovie);
    },
    async findPublicMovieBySlug(slug, at = Date.now()) {
      const result = await pool.request()
        .input('slug', sql.VarChar(280), slug)
        .input('at', sql.DateTime2, new Date(at))
        .query(
          `SELECT ${publicMovieProjection}
           FROM dbo.movies m
           ${publicMovieRating}
           ${publicMovieMedia}
           WHERE m.slug = @slug AND ${publicStatusFilter}
             AND ${publicBookableFilter('@at')};`,
        );
      return mapPublicMovie(result.recordset[0]);
    },
    async listPublicShowtimes({ movieId, from, to }, at = Date.now()) {
      const result = await pool.request()
        .input('movieId', sql.BigInt, movieId)
        .input('from', sql.DateTime2, from)
        .input('to', sql.DateTime2, to)
        .input('at', sql.DateTime2, new Date(at))
        .query(`${PUBLIC_SHOWTIME_SELECT}
          WHERE mv.movie_id = @movieId
            AND ${bookableShowtimeSql('@at')}
            AND s.start_at >= @from AND s.start_at <= @to
          ORDER BY s.start_at, s.showtime_id;`);
      return result.recordset.map(mapPublicShowtimeRow);
    },
    async getPublicShowtimeSeats({ showtimeId }, at = Date.now()) {
      const showtimeResult = await pool.request()
        .input('showtimeId', sql.BigInt, showtimeId)
        .input('at', sql.DateTime2, new Date(at))
        .query(`${PUBLIC_SHOWTIME_SELECT}
          WHERE s.showtime_id = @showtimeId
            AND ${bookableShowtimeSql('@at')};`);
      const showtimeRow = showtimeResult.recordset[0];
      if (!showtimeRow) return null;
      const seatResult = await pool.request()
        .input('showtimeId', sql.BigInt, showtimeId)
        .query(`SELECT
            CONVERT(varchar(20), ss.showtime_seat_id) AS id,
            CONVERT(varchar(20), ss.seat_id) AS seatId,
            s.seat_code AS code,
            s.row_label AS rowLabel,
            s.seat_number AS seatNumber,
            seat_type.type_code AS typeCode,
            seat_type.type_name AS typeName,
            seat_type.seat_unit_count AS unitCount,
            ss.final_price AS price,
            ss.seat_status AS status,
            layout_seat.row_position AS rowPosition,
            layout_seat.column_position AS columnPosition
          FROM dbo.showtime_seats ss
          JOIN dbo.seats s ON s.seat_id = ss.seat_id
          JOIN dbo.seat_types seat_type ON seat_type.seat_type_id = s.seat_type_id
          LEFT JOIN dbo.seat_layout_versions layout_version
            ON layout_version.auditorium_id = ss.auditorium_id AND layout_version.version_status = 'PUBLISHED'
          LEFT JOIN dbo.seat_layout_version_seats layout_seat
            ON layout_seat.layout_version_id = layout_version.layout_version_id
            AND layout_seat.seat_id = s.seat_id AND layout_seat.is_enabled = 1
          WHERE ss.showtime_id = @showtimeId
          ORDER BY COALESCE(layout_seat.row_position, 2147483647), s.row_label,
            COALESCE(layout_seat.column_position, s.seat_number), s.seat_number;`);
      const pricingContext = await readTicketPricingContext(() => pool.request(), showtimeId, at);
      const prices = new Map();
      for (const seat of pricingContext.seats) {
        if (prices.has(seat.showtimeSeatId)) continue;
        const members = seat.pairGroupId ? pricingContext.seats.filter((other) => other.pairGroupId === seat.pairGroupId) : [seat];
        try {
          const quote = priceTicketSelection(pricingContext, members.map((member) => member.showtimeSeatId), { checkAvailability: false, checkRelations: false });
          for (const item of quote.items) for (const id of item.seatIds) prices.set(id, { price: item.pricing.finalPrice / item.seatIds.length, pricing: item.pricing, pairPrice: ['COUPLE', 'SWEETBOX'].includes(item.seatType) ? item.pricing.finalPrice : null });
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          for (const member of members) prices.set(member.showtimeSeatId, { price: null, pricingError: error.code });
        }
      }
      return {
        showtime: mapPublicShowtimeRow(showtimeRow),
        seats: seatResult.recordset.map((row) => ({
          id: row.id,
          seatId: row.seatId,
          code: row.code,
          rowLabel: row.rowLabel,
          seatNumber: row.seatNumber,
          typeCode: row.typeCode,
          typeName: row.typeName,
          unitCount: row.unitCount,
          ...prices.get(row.id),
          pairGroupId: pricingContext.seats.find((seat) => seat.showtimeSeatId === row.id)?.pairGroupId ?? null,
          pairSeatIds: pricingContext.seats.filter((seat) => seat.pairGroupId && seat.pairGroupId === pricingContext.seats.find((item) => item.showtimeSeatId === row.id)?.pairGroupId).map((seat) => seat.showtimeSeatId),
          requiredSeatId: pricingContext.seats.find((seat) => seat.showtimeSeatId === row.id)?.requiredSeatId ?? null,
          status: pricingContext.seats.find((seat) => seat.showtimeSeatId === row.id)?.status ?? 'UNAVAILABLE',
          rowPosition: row.rowPosition,
          columnPosition: row.columnPosition,
        })),
      };
    },
    async updateMovie(id, patch, _at) {
      const { columns, media, trailers } = splitMovieMedia(patch);
      const keys = Object.keys(columns);
      const assignments = keys.map((key) => `${MOVIE_COLUMNS[key][0]} = @${key}`);
      const tx = new sql.Transaction(pool);
      try {
        await tx.begin();
        const request = tx.request().input('id', sql.BigInt, id);
        bindMovie(request, columns);
        const updated = await request.query(
          `UPDATE dbo.movies SET ${[...assignments, 'updated_at = SYSUTCDATETIME()'].join(', ')}
           OUTPUT CONVERT(varchar(20), inserted.movie_id) AS id WHERE movie_id = @id;`,
        );
        if (!updated.recordset[0]) {
          await tx.rollback();
          return null;
        }
        await writeMovieMedia(tx, id, media);
        if (trailers !== undefined) await writeMovieTrailers(tx, id, trailers);
        const row = await readMovieRow(tx, id);
        await tx.commit();
        return row;
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw movieWriteError(error);
      }
    },
    async createMovieVersion(movieId, version) {
      const request = pool.request().input('movieId', sql.BigInt, movieId);
      bindVersion(request, version);
      const keys = Object.keys(version);
      try {
        const result = await request.query(
          `INSERT INTO dbo.movie_versions (movie_id, ${keys.map((key) => VERSION_COLUMNS[key][0]).join(', ')})
           OUTPUT ${versionProjection('inserted.')}
           VALUES (@movieId, ${keys.map((key) => `@${key}`).join(', ')});`,
        );
        return mapMovieVersion(result.recordset[0]);
      } catch (error) {
        throw versionWriteError(error);
      }
    },
    async createShowtime(input, createdByUserId) {
      const tx = new sql.Transaction(pool);
      try {
        await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        const version = await tx.request().input('movieVersionId', sql.BigInt, input.movieVersionId).query(
          `SELECT mv.format_id, m.duration_minutes FROM dbo.movie_versions mv
           JOIN dbo.movies m ON m.movie_id = mv.movie_id
           JOIN dbo.screening_formats f ON f.format_id = mv.format_id AND f.is_active = 1
           WHERE mv.movie_version_id = @movieVersionId AND mv.is_active = 1;`,
        );
        if (!version.recordset[0]) throw invalidReference('movieVersionId does not exist.');
        if (Date.parse(`${input.endAt}Z`) - Date.parse(`${input.startAt}Z`) < version.recordset[0].duration_minutes * 60000) {
          throw invalidReference('endAt must allow the full movie duration.');
        }
        const formatId = version.recordset[0].format_id;
        const auditorium = await tx.request()
          .input('auditoriumId', sql.BigInt, input.auditoriumId)
          .input('branchId', sql.BigInt, input.branchId)
          .query(`SELECT a.is_active FROM dbo.auditoriums a JOIN dbo.branches b ON b.branch_id = a.branch_id
            WHERE a.auditorium_id = @auditoriumId AND a.branch_id = @branchId AND b.status = 'ACTIVE';`);
        if (!auditorium.recordset[0] || !auditorium.recordset[0].is_active) {
          throw invalidReference('auditoriumId must reference an active auditorium of the given branch.');
        }
        const supported = await tx.request()
          .input('auditoriumId', sql.BigInt, input.auditoriumId)
          .input('formatId', sql.Int, formatId)
          .query(`SELECT TOP (1) 1 AS supported FROM dbo.auditorium_screening_formats
            WHERE auditorium_id = @auditoriumId AND format_id = @formatId AND is_active = 1;`);
        if (!supported.recordset[0]) throw invalidReference('The auditorium does not support the screening format of this movie version.');
        const statusRow = await tx.request().input('status', sql.VarChar(30), input.status).query(
          `SELECT status_id FROM dbo.showtime_statuses WHERE status_code = @status AND is_active = 1;`,
        );
        if (!statusRow.recordset[0]) throw invalidReference('Showtime status is invalid.');
        const taken = await tx.request().input('code', sql.VarChar(40), input.showtimeCode)
          .query(`SELECT TOP (1) 1 AS taken FROM dbo.showtimes s WITH (UPDLOCK, HOLDLOCK) WHERE s.showtime_code = @code;`);
        if (taken.recordset[0]) throw showtimeCodeTaken();
        const startMs = Date.parse(`${input.startAt}Z`);
        const endMs = Date.parse(`${input.endAt}Z`);
        const busy = await tx.request()
          .input('auditoriumId', sql.BigInt, input.auditoriumId)
          .input('windowStart', sql.DateTime2, new Date(startMs - input.preparationMinutes * 60000))
          .input('windowEnd', sql.DateTime2, new Date(endMs + input.cleanupMinutes * 60000))
          .query(`SELECT TOP (1) 1 AS busy FROM dbo.showtimes s WITH (UPDLOCK, HOLDLOCK)
            JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
            WHERE s.auditorium_id = @auditoriumId AND st.status_code <> 'CANCELLED'
              AND DATEADD(MINUTE, s.cleanup_minutes, s.end_at) > @windowStart
              AND DATEADD(MINUTE, -s.preparation_minutes, s.start_at) < @windowEnd;`);
        if (busy.recordset[0]) throw showtimeOverlap();
        const insert = { ...input, statusId: statusRow.recordset[0].status_id, createdByUserId };
        delete insert.status;
        const insertRequest = tx.request();
        bindShowtime(insertRequest, insert);
        const keys = Object.keys(insert);
        const inserted = await insertRequest.query(
          `INSERT INTO dbo.showtimes (${keys.map((key) => SHOWTIME_COLUMNS[key][0]).join(', ')})
           OUTPUT CONVERT(varchar(20), inserted.showtime_id) AS id
           VALUES (${keys.map((key) => `@${key}`).join(', ')});`,
        );
        const showtimeId = inserted.recordset[0].id;
        await tx.request().input('showtimeId', sql.BigInt, showtimeId).query(
          `INSERT INTO dbo.showtime_seats (auditorium_id, showtime_id, seat_id, seat_status, base_price, final_price)
           SELECT st.auditorium_id, st.showtime_id, s.seat_id,
                  CASE WHEN EXISTS (SELECT 1 FROM dbo.seat_unavailability u
                    WHERE u.seat_id = s.seat_id AND u.status = 'ACTIVE'
                      AND u.start_at < st.end_at AND (u.end_at IS NULL OR u.end_at > st.start_at))
                    THEN 'UNAVAILABLE' ELSE 'AVAILABLE' END,
                  st.base_ticket_price,
                  st.base_ticket_price
           FROM dbo.showtimes st
           JOIN dbo.seats s ON s.auditorium_id = st.auditorium_id
           JOIN dbo.seat_types stp ON stp.seat_type_id = s.seat_type_id AND stp.is_active = 1
           JOIN dbo.seat_layout_versions lv ON lv.auditorium_id = st.auditorium_id AND lv.version_status = 'PUBLISHED'
           JOIN dbo.seat_layout_version_seats ls ON ls.layout_version_id = lv.layout_version_id
             AND ls.seat_id = s.seat_id AND ls.is_enabled = 1
           WHERE st.showtime_id = @showtimeId
             AND s.seat_status = 'ACTIVE'
             AND NOT EXISTS (
                 SELECT 1 FROM dbo.showtime_seats ss
                 WHERE ss.showtime_id = st.showtime_id AND ss.seat_id = s.seat_id
             );
           IF @@ROWCOUNT = 0 THROW 51007, N'The auditorium has no enabled seats in its published layout.', 1;`
        );
        const row = await tx.request().input('id', sql.BigInt, showtimeId).query(
          `SELECT ${showtimeProjection()} FROM dbo.showtimes s
           JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
           WHERE s.showtime_id = @id;`,
        );
        await tx.commit();
        return mapShowtime(row.recordset[0]);
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw showtimeWriteError(error);
      }
    },
    async updateShowtime(showtimeId, patch, actorUserId) {
      const tx = new sql.Transaction(pool);
      try {
        await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        const existingResult = await tx.request().input('id', sql.BigInt, showtimeId).query(
          `SELECT CONVERT(varchar(20), s.showtime_id) AS id,
                  s.showtime_code AS showtimeCode,
                  CONVERT(varchar(20), s.branch_id) AS branchId,
                  CONVERT(varchar(20), s.auditorium_id) AS auditoriumId,
                  CONVERT(varchar(20), s.movie_version_id) AS movieVersionId,
                  s.status_id AS statusId,
                  st.status_code AS statusCode,
                  s.start_at AS startAt,
                  s.end_at AS endAt,
                  s.preparation_minutes AS preparationMinutes,
                  s.cleanup_minutes AS cleanupMinutes,
                  s.base_ticket_price AS baseTicketPrice,
                  s.screening_type_code AS screeningTypeCode,
                  s.sales_open_at AS salesOpenAt,
                  s.sales_close_at AS salesCloseAt,
                  m.duration_minutes AS durationMinutes
           FROM dbo.showtimes s WITH (UPDLOCK, HOLDLOCK)
           JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
           JOIN dbo.movie_versions mv ON mv.movie_version_id = s.movie_version_id
           JOIN dbo.movies m ON m.movie_id = mv.movie_id
           WHERE s.showtime_id = @id;`,
        );
        const current = existingResult.recordset[0];
        if (!current) {
          await tx.commit();
          return null;
        }
        const modifyingFields = Object.keys(patch);
        if (current.statusCode === 'COMPLETED' && (modifyingFields.some((key) => key !== 'status') || patch.status !== 'COMPLETED')) {
          throw new HttpError(409, 'SHOWTIME_TERMINAL', 'Completed showtimes cannot be modified.');
        }

        const nextStartAt = patch.startAt ?? toStamp(current.startAt);
        const nextEndAt = patch.endAt ?? toStamp(current.endAt);
        const nextPrep = patch.preparationMinutes ?? current.preparationMinutes;
        const nextCleanup = patch.cleanupMinutes ?? current.cleanupMinutes;
        const nextPrice = 'baseTicketPrice' in patch ? patch.baseTicketPrice : Number(current.baseTicketPrice);
        const nextStatus = patch.status ?? current.statusCode;
        const nextScreeningType = patch.screeningTypeCode ?? current.screeningTypeCode;
        const nextSalesOpenAt = 'salesOpenAt' in patch ? patch.salesOpenAt : toStamp(current.salesOpenAt);
        const nextSalesCloseAt = 'salesCloseAt' in patch ? patch.salesCloseAt : toStamp(current.salesCloseAt);

        const startMs = Date.parse(`${nextStartAt}Z`);
        const endMs = Date.parse(`${nextEndAt}Z`);
        if (endMs <= startMs) throw invalidReference('endAt must be after startAt.');
        if (endMs - startMs < current.durationMinutes * 60000) {
          throw invalidReference('endAt must allow the full movie duration.');
        }
        if (nextSalesOpenAt && nextSalesCloseAt && nextSalesCloseAt <= nextSalesOpenAt) {
          throw invalidReference('salesCloseAt must be after salesOpenAt.');
        }

        const statusRow = await tx.request().input('status', sql.VarChar(30), nextStatus).query(
          `SELECT status_id FROM dbo.showtime_statuses WHERE status_code = @status AND is_active = 1;`,
        );
        if (!statusRow.recordset[0]) throw invalidReference('Showtime status is invalid.');
        const nextStatusId = statusRow.recordset[0].status_id;

        const priceChanged = nextPrice !== Number(current.baseTicketPrice) || nextScreeningType !== current.screeningTypeCode;
        const cancelling = nextStatus === 'CANCELLED' && current.statusCode !== 'CANCELLED';
        const timeChanged = nextStartAt !== toStamp(current.startAt) || nextEndAt !== toStamp(current.endAt)
          || nextPrep !== current.preparationMinutes || nextCleanup !== current.cleanupMinutes;

        if (cancelling || priceChanged || timeChanged) {
          const activeUsage = await tx.request().input('showtimeId', sql.BigInt, showtimeId).query(
            `SELECT TOP (1) 1 AS inUse
             FROM dbo.showtime_seats ss WITH (UPDLOCK, HOLDLOCK)
             WHERE ss.showtime_id = @showtimeId AND ss.seat_status IN ('HELD', 'BOOKED', 'SOLD')
             UNION ALL
             SELECT TOP (1) 1 AS inUse
             FROM dbo.bookings b WITH (UPDLOCK, HOLDLOCK)
             JOIN dbo.booking_statuses bs ON bs.booking_status_id = b.booking_status_id
             WHERE b.showtime_id = @showtimeId AND bs.status_code IN ('PENDING_PAYMENT', 'CONFIRMED');`,
          );
          if (activeUsage.recordset.length > 0) {
            throw new HttpError(409, 'SHOWTIME_IN_USE', 'The showtime has active seat holds or bookings and cannot be cancelled, rescheduled, or repriced.');
          }
        }

        if (nextStatus !== 'CANCELLED' && (timeChanged || current.statusCode === 'CANCELLED')) {
          const busy = await tx.request()
            .input('showtimeId', sql.BigInt, showtimeId)
            .input('auditoriumId', sql.BigInt, current.auditoriumId)
            .input('windowStart', sql.DateTime2, new Date(startMs - nextPrep * 60000))
            .input('windowEnd', sql.DateTime2, new Date(endMs + nextCleanup * 60000))
            .query(`SELECT TOP (1) 1 AS busy FROM dbo.showtimes s WITH (UPDLOCK, HOLDLOCK)
              JOIN dbo.showtime_statuses st ON st.status_id = s.status_id
              WHERE s.auditorium_id = @auditoriumId AND s.showtime_id <> @showtimeId AND st.status_code <> 'CANCELLED'
                AND DATEADD(MINUTE, s.cleanup_minutes, s.end_at) > @windowStart
                AND DATEADD(MINUTE, -s.preparation_minutes, s.start_at) < @windowEnd;`);
          if (busy.recordset[0]) throw showtimeOverlap();
        }

        await tx.request()
          .input('id', sql.BigInt, showtimeId)
          .input('statusId', sql.SmallInt, nextStatusId)
          .input('startAt', sql.DateTime2, new Date(startMs))
          .input('endAt', sql.DateTime2, new Date(endMs))
          .input('preparationMinutes', sql.SmallInt, nextPrep)
          .input('cleanupMinutes', sql.SmallInt, nextCleanup)
          .input('baseTicketPrice', sql.Decimal(12, 2), nextPrice)
          .input('screeningTypeCode', sql.VarChar(30), nextScreeningType)
          .input('salesOpenAt', sql.DateTime2, nextSalesOpenAt ? new Date(`${nextSalesOpenAt}Z`) : null)
          .input('salesCloseAt', sql.DateTime2, nextSalesCloseAt ? new Date(`${nextSalesCloseAt}Z`) : null)
          .query(`UPDATE dbo.showtimes
            SET status_id = @statusId,
                start_at = @startAt,
                end_at = @endAt,
                preparation_minutes = @preparationMinutes,
                cleanup_minutes = @cleanupMinutes,
                base_ticket_price = @baseTicketPrice,
                screening_type_code = @screeningTypeCode,
                sales_open_at = @salesOpenAt,
                sales_close_at = @salesCloseAt,
                updated_at = SYSUTCDATETIME()
            WHERE showtime_id = @id;`);

        if (priceChanged) {
          await tx.request()
            .input('showtimeId', sql.BigInt, showtimeId)
            .input('baseTicketPrice', sql.Decimal(12, 2), nextPrice)
            .query(`UPDATE ss
              SET ss.base_price = @baseTicketPrice,
                  ss.final_price = @baseTicketPrice,
                  ss.updated_at = SYSUTCDATETIME()
              FROM dbo.showtime_seats ss
              JOIN dbo.seats s ON s.seat_id = ss.seat_id
              JOIN dbo.seat_types stp ON stp.seat_type_id = s.seat_type_id
              WHERE ss.showtime_id = @showtimeId
                AND ss.seat_status IN ('AVAILABLE', 'UNAVAILABLE', 'BLOCKED');`);
        }

        const changeType = cancelling
          ? 'CANCELLATION'
          : current.statusCode === 'CANCELLED' && nextStatus !== 'CANCELLED'
            ? 'RESTORATION'
            : timeChanged
              ? 'TIME_CHANGE'
              : null;
        if (changeType) {
          await tx.request()
            .input('showtimeId', sql.BigInt, showtimeId)
            .input('actorUserId', sql.BigInt, actorUserId)
            .input('changeType', sql.VarChar(30), changeType)
            .input('oldStatusId', sql.SmallInt, current.statusId)
            .input('newStatusId', sql.SmallInt, nextStatusId)
            .input('oldStartAt', sql.DateTime2, current.startAt)
            .input('newStartAt', sql.DateTime2, new Date(startMs))
            .input('oldEndAt', sql.DateTime2, current.endAt)
            .input('newEndAt', sql.DateTime2, new Date(endMs))
            .input('reason', sql.NVarChar(1000), 'Admin schedule update')
            .query(`INSERT INTO dbo.showtime_schedule_changes (
                showtime_id, changed_by_user_id, change_type,
                old_status_id, new_status_id,
                old_start_at, new_start_at, old_end_at, new_end_at, change_reason
              ) VALUES (
                @showtimeId, @actorUserId, @changeType,
                @oldStatusId, @newStatusId,
                @oldStartAt, @newStartAt, @oldEndAt, @newEndAt, @reason
              );`);
        }

        await tx.request()
          .input('actorUserId', sql.BigInt, actorUserId)
          .input('branchId', sql.BigInt, current.branchId)
          .input('entityId', sql.NVarChar(100), showtimeId)
          .input('oldValues', sql.NVarChar(sql.MAX), JSON.stringify({
            status: current.statusCode,
            startAt: toStamp(current.startAt),
            endAt: toStamp(current.endAt),
            preparationMinutes: current.preparationMinutes,
            cleanupMinutes: current.cleanupMinutes,
            baseTicketPrice: Number(current.baseTicketPrice),
            screeningTypeCode: current.screeningTypeCode,
          }))
          .input('newValues', sql.NVarChar(sql.MAX), JSON.stringify({
            status: nextStatus,
            startAt: nextStartAt,
            endAt: nextEndAt,
            preparationMinutes: nextPrep,
            cleanupMinutes: nextCleanup,
            baseTicketPrice: nextPrice,
            screeningTypeCode: nextScreeningType,
          }))
          .query(`INSERT INTO dbo.audit_logs (user_id, branch_id, action_code, entity_type, entity_id, old_values, new_values)
            VALUES (@actorUserId, @branchId, 'SHOWTIME_UPDATE', 'showtimes', @entityId, @oldValues, @newValues);`);

        const row = await tx.request().input('id', sql.BigInt, showtimeId)
          .query(`SELECT ${SHOWTIME_ENRICHED_SELECT} WHERE s.showtime_id = @id;`);
        await tx.commit();
        return mapShowtime(row.recordset[0]);
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw showtimeWriteError(error);
      }
    },
    async listShowtimes({ after, limit, branchId, movieId }) {
      const result = await pool.request()
        .input('after', sql.BigInt, after).input('limit', sql.Int, limit)
        .input('branchId', sql.BigInt, branchId).input('movieId', sql.BigInt, movieId)
        .query(`SELECT TOP (@limit) ${SHOWTIME_ENRICHED_SELECT}
         WHERE s.showtime_id > @after AND (@branchId IS NULL OR s.branch_id = @branchId)
           AND (@movieId IS NULL OR mv.movie_id = @movieId)
         ORDER BY s.showtime_id;`);
      return result.recordset.map(mapShowtime);
    },
    async findShowtime(showtimeId) {
      const result = await pool.request()
        .input('showtimeId', sql.BigInt, showtimeId)
        .query(`
          SELECT ${SHOWTIME_ENRICHED_SELECT} WHERE s.showtime_id = @showtimeId;
          SELECT
            CONVERT(varchar(20), ss.showtime_seat_id) AS id,
            CONVERT(varchar(20), ss.seat_id) AS seatId,
            se.seat_code AS code,
            se.row_label AS rowLabel,
            se.seat_number AS seatNumber,
            st.type_code AS typeCode,
            st.type_name AS typeName,
            ss.base_price AS basePrice,
            ss.final_price AS finalPrice,
            ss.seat_status AS status
          FROM dbo.showtime_seats ss
          JOIN dbo.seats se ON se.seat_id = ss.seat_id
          JOIN dbo.seat_types st ON st.seat_type_id = se.seat_type_id
          WHERE ss.showtime_id = @showtimeId
          ORDER BY se.row_label, se.seat_number;
          SELECT
            CONVERT(varchar(20), sc.change_id) AS id,
            sc.change_type AS changeType,
            os.status_code AS oldStatusCode,
            ns.status_code AS newStatusCode,
            sc.old_start_at AS oldStartAt,
            sc.new_start_at AS newStartAt,
            sc.old_end_at AS oldEndAt,
            sc.new_end_at AS newEndAt,
            sc.change_reason AS reason,
            u.full_name AS changedByName,
            sc.changed_at AS changedAt
          FROM dbo.showtime_schedule_changes sc
          LEFT JOIN dbo.showtime_statuses os ON os.status_id = sc.old_status_id
          LEFT JOIN dbo.showtime_statuses ns ON ns.status_id = sc.new_status_id
          LEFT JOIN dbo.users u ON u.user_id = sc.changed_by_user_id
          WHERE sc.showtime_id = @showtimeId
          ORDER BY sc.changed_at DESC, sc.change_id DESC;
        `);
      const showtimeRow = result.recordsets[0][0];
      if (!showtimeRow) return null;
      const seats = result.recordsets[1].map((seat) => ({
        ...seat,
        basePrice: Number(seat.basePrice),
        finalPrice: Number(seat.finalPrice),
      }));
      const scheduleChanges = result.recordsets[2].map((change) => ({
        ...change,
        oldStartAt: toStamp(change.oldStartAt),
        newStartAt: toStamp(change.newStartAt),
        oldEndAt: toStamp(change.oldEndAt),
        newEndAt: toStamp(change.newEndAt),
        changedAt: change.changedAt.toISOString(),
      }));
      return {
        ...mapShowtime(showtimeRow),
        seats,
        scheduleChanges,
      };
    },
  };
}
