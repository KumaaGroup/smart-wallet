import { ethers } from "hardhat";
import { getDeployer } from "./signers/getDeployer";

const TOKEN_DECIMALS = 6;
const INITIAL_SUPPLY = ethers.parseUnits("1000000000", TOKEN_DECIMALS);

function requireFactoryAddress(): string {
	const value = process.env.TOKEN_FACTORY_ADDRESS;

	if (!value) {
		throw new Error("TOKEN_FACTORY_ADDRESS is not set");
	}
	if (!ethers.isAddress(value) || value === ethers.ZeroAddress) {
		throw new Error(`TOKEN_FACTORY_ADDRESS is not a valid address: ${value}`);
	}

	return value;
}

function requireSymbols(): string[] {
	const symbols = (process.env.TOKEN_SYMBOLS ?? "")
		.split(",")
		.map(symbol => symbol.trim())
		.filter(symbol => symbol !== "");

	if (symbols.length === 0) {
		throw new Error("TOKEN_SYMBOLS is not set — expected a comma-separated list such as cfEUR,cfUSD");
	}

	const duplicates = symbols.filter((symbol, index) => symbols.indexOf(symbol) !== index);
	if (duplicates.length > 0) {
		throw new Error(`TOKEN_SYMBOLS lists ${duplicates.join(", ")} more than once`);
	}

	return symbols;
}

/**
 * Deploys one CurrencyToken per symbol in TOKEN_SYMBOLS through the TokenFactory
 * at TOKEN_FACTORY_ADDRESS: 6 decimals, 1,000,000,000 tokens minted to the
 * signer, which also becomes each token's owner. The token's name is its symbol.
 *
 * The signer must hold DEPLOYER_ROLE on the factory; with DEPLOYER_SIGNER=kms
 * and AWS_KMS_KEY_ID set to the backend's blockchain key, that is the platform
 * admin wallet. Every symbol, the role and the pause state are checked before
 * anything is sent, because a symbol can be registered only once.
 */
async function main() {
	const factoryAddress = requireFactoryAddress();
	const symbols = requireSymbols();

	const deployer = await getDeployer();
	const owner = await deployer.getAddress();
	const factory = await ethers.getContractAt("TokenFactory", factoryAddress, deployer);

	if (!(await factory.hasRole(await factory.DEPLOYER_ROLE(), owner))) {
		throw new Error(`${owner} does not hold DEPLOYER_ROLE on the TokenFactory at ${factoryAddress}`);
	}
	if (await factory.paused()) {
		throw new Error(`The TokenFactory at ${factoryAddress} is paused`);
	}

	const registered = [];
	for (const symbol of symbols) {
		const existing = await factory.tokens(symbol);
		if (existing !== ethers.ZeroAddress) {
			registered.push(`${symbol} (${existing})`);
		}
	}
	if (registered.length > 0) {
		throw new Error(
			`Already registered on the factory: ${registered.join(", ")}. ` +
				"A symbol can be registered only once; remove it from TOKEN_SYMBOLS if an earlier run deployed it."
		);
	}

	console.log("TokenFactory:  ", factoryAddress);
	console.log("Owner:         ", owner);
	console.log("Decimals:      ", TOKEN_DECIMALS);
	console.log("Initial supply:", ethers.formatUnits(INITIAL_SUPPLY, TOKEN_DECIMALS));
	console.log();

	for (const symbol of symbols) {
		const tx = await factory.deployToken(symbol, symbol, owner, TOKEN_DECIMALS, INITIAL_SUPPLY);
		const receipt = await tx.wait();
		if (!receipt || receipt.status !== 1) {
			throw new Error(`deployToken(${symbol}) failed in transaction ${tx.hash}`);
		}

		const deployed = receipt.logs
			.filter(log => log.address.toLowerCase() === factoryAddress.toLowerCase())
			.map(log => factory.interface.parseLog(log))
			.find(event => event?.name === "TokenDeployed");
		if (!deployed) {
			throw new Error(`deployToken(${symbol}) emitted no TokenDeployed event in transaction ${tx.hash}`);
		}

		console.log(`${symbol} deployed to ${deployed.args.token} (tx ${tx.hash})`);
	}
}

main().catch(error => {
	console.error(error);
	process.exitCode = 1;
});
