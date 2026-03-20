import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router";
import { Button } from "@/components/v2/buttons/Button";
import { useSession } from "@/lib/auth-client";
import { useAxiosInstance } from "@/services/useAxiosInstance";
import LoadingScreen from "./LoadingScreen";

type ConnectState = "loading" | "confirm" | "success" | "error";

export const ConnectView = () => {
	const [searchParams] = useSearchParams();
	const navigate = useNavigate();
	const { data: session, isPending } = useSession();
	const axiosInstance = useAxiosInstance();

	const code = searchParams.get("code");

	const [state, setState] = useState<ConnectState>("loading");
	const [errorMessage, setErrorMessage] = useState("");
	const [isSubmitting, setIsSubmitting] = useState(false);

	useEffect(() => {
		if (isPending) return;

		if (!session?.user) {
			const returnUrl = `/connect${code ? `?code=${code}` : ""}`;
			navigate(`/sign-in?redirect=${encodeURIComponent(returnUrl)}`);
			return;
		}

		if (!code) {
			setErrorMessage("No linking code provided. Please run /pillar connect again.");
			setState("error");
			return;
		}

		setState("confirm");
	}, [session, isPending, code, navigate]);

	const handleConfirm = async () => {
		if (!code) return;

		setIsSubmitting(true);
		try {
			await axiosInstance.post("/internal/pillar-connect/confirm", { code });
			setState("success");
		} catch (err: any) {
			const data = err?.response?.data;
			if (data?.error === "code_expired") {
				setErrorMessage("This linking code has expired. Please run /pillar connect again.");
			} else if (data?.error === "code_already_used") {
				setErrorMessage("This linking code has already been used.");
			} else if (data?.error === "code_not_found") {
				setErrorMessage("Invalid linking code. Please run /pillar connect again.");
			} else {
				setErrorMessage(data?.message || "Something went wrong. Please try again.");
			}
			setState("error");
		} finally {
			setIsSubmitting(false);
		}
	};

	if (state === "loading") {
		return (
			<div className="w-screen h-screen flex items-center justify-center">
				<LoadingScreen />
			</div>
		);
	}

	if (state === "success") {
		return (
			<div className="w-screen h-screen flex items-center justify-center p-8">
				<div className="max-w-md flex flex-col gap-4 text-center">
					<div className="text-5xl mb-2">✓</div>
					<h1 className="text-xl font-semibold text-t1">Account Linked</h1>
					<p className="text-t2 text-sm">
						Your Discord account is now linked to your Autumn account.
						You can close this window and return to Discord.
					</p>
					<div className="flex justify-center">
						<Button onClick={() => window.close()} variant="secondary" className="mt-4">
							Close Window
						</Button>
					</div>
				</div>
			</div>
		);
	}

	if (state === "error") {
		return (
			<div className="w-screen h-screen flex items-center justify-center p-8">
				<div className="max-w-md flex flex-col gap-4 text-center">
					<div className="text-red-600 text-5xl mb-2">⚠️</div>
					<h1 className="text-xl font-semibold text-t1">Linking Failed</h1>
					<p className="text-t2 text-sm">{errorMessage}</p>
					<div className="flex justify-center">
						<Button onClick={() => window.close()} variant="secondary" className="mt-4">
							Close Window
						</Button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="w-screen h-screen flex items-center justify-center p-8">
			<div className="max-w-md flex flex-col gap-4 text-center">
				<div className="text-5xl mb-2">🔗</div>
				<h1 className="text-xl font-semibold text-t1">Link Your Account</h1>
				<p className="text-t2 text-sm">
					Connect your Discord identity to your Autumn account so the bot
					can access your account information.
				</p>
				{session?.user?.email && (
					<p className="text-t3 text-xs">
						Signed in as <strong>{session.user.email}</strong>
					</p>
				)}
				<div className="flex justify-center gap-3 mt-2">
					<Button onClick={() => window.close()} variant="secondary">
						Cancel
					</Button>
					<Button onClick={handleConfirm} disabled={isSubmitting}>
						{isSubmitting ? "Linking..." : "Link Account"}
					</Button>
				</div>
			</div>
		</div>
	);
};
