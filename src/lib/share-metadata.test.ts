import { describe, expect, it } from 'vitest';
import { SIGNUP_SHARE_TITLE, signupShareDescription } from './share-metadata';

describe('sign-up link preview metadata', () => {
	it('summarises the week, session count, and public availability', () => {
		expect(
			signupShareDescription({
				weekRangeLabel: 'Mon 10 Nov – Sun 16 Nov 2025',
				swimCount: 3,
				totalSpots: 30,
				signedUpSpots: 12
			})
		).toBe(
			'Mon 10 Nov – Sun 16 Nov 2025 · 3 swims · 12 of 30 spots taken. Sign up for a lane with UCL Swimming.'
		);
		expect(SIGNUP_SHARE_TITLE).toBe('Fitness Squad Sessions — UCL Swimming');
	});

	it('uses singular labels for one swim and one spot', () => {
		expect(
			signupShareDescription({
				weekRangeLabel: 'Mon 10 Nov – Sun 16 Nov 2025',
				swimCount: 1,
				totalSpots: 1,
				signedUpSpots: 0
			})
		).toContain('1 swim · 0 of 1 spot taken');
	});

	it('omits empty week labels and availability when no spots are configured', () => {
		expect(
			signupShareDescription({
				weekRangeLabel: '',
				swimCount: 0,
				totalSpots: 0,
				signedUpSpots: 0
			})
		).toBe('0 swims. Sign up for a lane with UCL Swimming.');
	});
});
