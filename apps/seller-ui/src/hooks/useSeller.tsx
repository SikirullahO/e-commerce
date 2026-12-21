import { useQuery } from "@tanstack/react-query";
import { isUnauthenticated } from "packages/utils/http";
import axiosInstance from "../utils/axiosInstance";

/** The signed-in seller, or null for a visitor who is not signed in. */
const fetchSeller = async () => {
  try {
    const response = await axiosInstance.get("/api/logged-in-seller");
    return response.data.seller;
  } catch (error) {
    if (isUnauthenticated(error)) return null;
    throw error;
  }
};

const useSeller = () => {
  const {
    data: seller,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["seller"],
    queryFn: fetchSeller,
    staleTime: 1000 * 60 * 5,
    // Only network or server errors are worth retrying; "not signed in" is an answer.
    retry: 1,
  });

  return { seller, isLoading, isError, refetch };
};

export default useSeller;
