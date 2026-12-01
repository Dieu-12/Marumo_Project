import { HttpError } from '../utils/validation.js';
import { parseMovieInput, parseMovieId, parseMovieQuery, parseMovieVersionInput, parseShowtimeId, parseShowtimeInput, parseShowtimePatchInput, parseShowtimeQuery } from '../utils/catalogValidation.js';
import { createCatalogService } from '../services/catalogService.js';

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
