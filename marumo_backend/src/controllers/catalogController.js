import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../utils/validation.js';
import { parseMovieInput, parseMovieId, parseMovieQuery, parseMovieVersionInput, parseShowtimeId, parseShowtimeInput, parseShowtimePatchInput, parseShowtimeQuery } from '../utils/catalogValidation.js';
import { createCatalogService } from '../services/catalogService.js';

const UPLOAD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/posters');
const UPLOAD_LIMIT_BYTES = 6 * 1024 * 1024;
const IMAGE_EXTENSION_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function requireMovie(movie) {
  if (!movie) throw new HttpError(404, 'MOVIE_NOT_FOUND', 'Movie not found.');
  return movie;
}

export function createCatalogController(repository, { now = Date.now } = {}) {
  const service = createCatalogService(repository, { now });
  return {
    async catalogOptions(_req, res) {
      res.status(200).json(await service.catalogOptions());
    },
    async listMovies(req, res) {
      const query = parseMovieQuery(req.query);
      const rows = await service.listMovies(query);
      const movies = rows.slice(0, query.limit);
      const nextAfter = rows.length > query.limit ? movies[movies.length - 1].id : null;
      res.status(200).json({ movies, nextAfter });
    },
    async getMovie(req, res) {
      const movie = requireMovie(await service.findMovie(parseMovieId(req.params.movieId)));
      res.status(200).json({ movie });
    },
    async createMovie(req, res) {
      const movie = await service.createMovie(parseMovieInput(req.body));
      res.status(201).location(`/admin/movies/${movie.id}`).json({ movie });
    },
    async updateMovie(req, res) {
      const id = parseMovieId(req.params.movieId);
      const movie = requireMovie(await service.updateMovie(id, parseMovieInput(req.body, { partial: true })));
      res.status(200).json({ movie });
    },
    async uploadMoviePoster(req, res) {
      const dataUrl = req.body?.dataUrl;
      const match = typeof dataUrl === 'string' && dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new HttpError(400, 'INVALID_INPUT', 'A png, jpeg, or webp image data URL is required.');
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length === 0 || buffer.length > UPLOAD_LIMIT_BYTES) {
        throw new HttpError(400, 'INVALID_INPUT', 'Poster image must be 6 MB or smaller.');
      }
      await mkdir(UPLOAD_DIR, { recursive: true });
      const fileName = `poster-${Date.now()}-${randomUUID()}.${IMAGE_EXTENSION_BY_MIME[match[1]]}`;
      await writeFile(path.join(UPLOAD_DIR, fileName), buffer);
      res.status(201).json({ url: `/public/posters/${fileName}` });
    },
    async createMovieVersion(req, res) {
      const movieId = parseMovieId(req.params.movieId);
      requireMovie(await service.findMovie(movieId));
      const version = await service.createMovieVersion(movieId, parseMovieVersionInput(req.body));
      res.status(201).location(`/admin/movies/${movieId}/versions/${version.id}`).json({ version });
    },
    async listMovieVersions(req, res) {
      const movieId = parseMovieId(req.params.movieId);
      requireMovie(await service.findMovie(movieId));
      res.status(200).json({ versions: await service.listMovieVersions(movieId) });
    },
    async createShowtime(req, res) {
      const showtime = await service.createShowtime(parseShowtimeInput(req.body), req.session.userId);
      res.status(201).location(`/admin/showtimes/${showtime.id}`).json({ showtime });
    },
    async updateShowtime(req, res) {
      const showtimeId = parseShowtimeId(req.params.showtimeId);
      const showtime = await service.updateShowtime(showtimeId, parseShowtimePatchInput(req.body), req.session.userId);
      if (!showtime) throw new HttpError(404, 'SHOWTIME_NOT_FOUND', 'Showtime not found.');
      res.status(200).json({ showtime });
    },
    async listShowtimes(req, res) {
      const query = parseShowtimeQuery(req.query);
      const rows = await service.listShowtimes(query);
      const showtimes = rows.slice(0, query.limit);
      const nextAfter = rows.length > query.limit ? showtimes[showtimes.length - 1].id : null;
      res.status(200).json({ showtimes, nextAfter });
    },
    async getShowtime(req, res) {
      const showtime = await service.findShowtime(parseShowtimeId(req.params.showtimeId));
      if (!showtime) throw new HttpError(404, 'SHOWTIME_NOT_FOUND', 'Showtime not found.');
      res.status(200).json({ showtime });
    },
    async listBranchShowtimes(req, res) {
      const branchId = parseMovieId(req.params.branchId);
      const branch = await repository.findAdminBranch({ userId: req.session.userId, branchId }, now());
      if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND', 'Branch not found.');
      const query = parseShowtimeQuery({ ...req.query, branchId });
      const rows = await service.listShowtimes(query);
      const showtimes = rows.slice(0, query.limit);
      const nextAfter = rows.length > query.limit ? showtimes[showtimes.length - 1].id : null;
      res.status(200).json({ showtimes, nextAfter });
    },
  };
}
