<script lang="ts">
	export let size = 36;
	export let className = "";

	const gradId = `bm-${Math.random().toString(36).slice(2, 8)}`;
</script>

<span
	class="inline-flex flex-shrink-0 items-center justify-center {className}"
	style="width:{size}px;height:{size}px"
	aria-hidden="true"
>
	<svg
		viewBox="0 0 40 40"
		width={size}
		height={size}
		fill="none"
		xmlns="http://www.w3.org/2000/svg"
	>
		<defs>
			<linearGradient id={gradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
				<stop stop-color="#D9839E" />
				<stop offset="1" stop-color="#A03F60" />
			</linearGradient>
		</defs>
		<rect width="40" height="40" rx="12" fill={`url(#${gradId})`} />
		<path
			d="M20 8.5c-6.4 0-11.5 4.2-11.5 9.4 0 2.9 1.6 5.5 4.1 7.2l-1.4 4.4 4.9-2c1.2.3 2.5.5 3.9.5 6.4 0 11.5-4.2 11.5-9.4S26.4 8.5 20 8.5Z"
			fill="white"
			fill-opacity="0.94"
		/>
		<path
			d="M20 21.6s-3.5-2-3.5-4.5c0-1.2 1-2.2 2.2-2.2.5 0 1 .2 1.3.7.3-.5.8-.7 1.3-.7 1.2 0 2.2 1 2.2 2.2 0 2.5-3.5 4.5-3.5 4.5Z"
			fill={`url(#${gradId})`}
		/>
	</svg>
</span>
