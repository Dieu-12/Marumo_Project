import { PUBLIC_MOVIE_STATUSES } from '../constants/catalog.js';

export function showtimeSalesSql(at) {
  return `st.is_active = 1 AND st.status_code IN ('SCHEDULED', 'OPEN_FOR_BOOKING')
    AND s.start_at > ${at}
    AND (s.sales_open_at IS NULL OR s.sales_open_at <= ${at})
    AND (s.sales_close_at IS NULL OR s.sales_close_at > ${at})
    AND EXISTS (
      SELECT 1 FROM dbo.movie_versions eligibleVersion
      JOIN dbo.movies eligibleMovie ON eligibleMovie.movie_id = eligibleVersion.movie_id
        AND eligibleMovie.status IN (${PUBLIC_MOVIE_STATUSES.map(status => `'${status}'`).join(', ')})
      JOIN dbo.screening_formats eligibleFormat ON eligibleFormat.format_id = eligibleVersion.format_id AND eligibleFormat.is_active = 1
      JOIN dbo.branches eligibleBranch ON eligibleBranch.branch_id = s.branch_id AND eligibleBranch.status = 'ACTIVE'
      JOIN dbo.auditoriums eligibleRoom ON eligibleRoom.auditorium_id = s.auditorium_id
        AND eligibleRoom.branch_id = s.branch_id AND eligibleRoom.is_active = 1
      WHERE eligibleVersion.movie_version_id = s.movie_version_id AND eligibleVersion.is_active = 1
    )`;
}

export function bookableShowtimeSql(at) {
  return `${showtimeSalesSql(at)}
    AND EXISTS (SELECT 1 FROM dbo.showtime_seats eligibleSeat
      WHERE eligibleSeat.showtime_id = s.showtime_id AND eligibleSeat.seat_status = 'AVAILABLE')`;
}
