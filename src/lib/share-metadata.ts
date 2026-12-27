export const SIGNUP_SHARE_TITLE = 'Fitness Squad Sessions — UCL Swimming';

export interface SignupShareSummary {
	weekRangeLabel: string;
	swimCount: number;
	totalSpots: number;
	signedUpSpots: number;
}

/** A concise, public summary suitable for link-preview descriptions. */
export function signupShareDescription({
	weekRangeLabel,
	swimCount,
	totalSpots,
	signedUpSpots
}: SignupShareSummary): string {
	const facts = [
		weekRangeLabel.trim(),
		`${swimCount} ${swimCount === 1 ? 'swim' : 'swims'}`
	];

	if (totalSpots > 0) {
		facts.push(
			`${signedUpSpots} of ${totalSpots} ${totalSpots === 1 ? 'spot' : 'spots'} taken`
		);
	}

	return `${facts.filter(Boolean).join(' · ')}. Sign up for a lane with UCL Swimming.`;
}
